/**
 * WPL strategy tree-walking interpreter (ADR-0024).
 *
 * Executes a compiled {@link IrPolicy} for one robot for one tick against a
 * narrow {@link RobotContext}. The interpreter is a small recursive
 * `execStmt`/`evalExpr` pair — no bytecode, no `eval`, no `WarehouseSim` import —
 * so it is unit-testable against a fake context with no sim standing up.
 *
 * Per-tick arbitration is exactly ADR-0022's: rules are tried in file order; the
 * first rule whose guard evaluates true owns the tick; its body runs top-down.
 * A body may commit an action, do nothing, `yield` to the next rule in file
 * order, or `done` (early-exit the whole evaluation). The mandatory `default`
 * floor runs only when no preceding rule's guard matched or a rule yielded past
 * every rule; it cannot yield (guaranteed by validation).
 *
 * Control flow (`yield`/`done`) is signalled with internal exceptions caught by
 * {@link runPolicy}; they never escape. Every builtin — query or action — lowers
 * to a uniform `call`, dispatched by name against the context. The context's
 * implementation of that method decides whether the call reads state or commits
 * an effect; the interpreter does not distinguish the two.
 */

import type { IrExpr, IrPolicy, IrStmt } from "wpl-language";

/**
 * A runtime WPL value. `Maybe` is a tagged union (ADR-0024) so `match`
 * destructures on the tag rather than conflating "absent" with a falsy field.
 * Opaque handles (`Target`/`Item`/`Order`) are passed through as whatever the
 * context returns — the interpreter never inspects their internals.
 */
export type WplValue = number | boolean | WplMaybe | WplHandle;

/** An opaque domain handle (a Target, Item, or Order) produced by the context. */
export type WplHandle = {
    readonly __handle: string;
    readonly [k: string]: unknown;
};

/** The runtime representation of `Maybe<T>` — a tag plus, when present, a value. */
export type WplMaybe =
    | { readonly some: false }
    | { readonly some: true; readonly value: WplValue };

/** Convenience constructors for the tagged `Maybe` union. */
export const Maybe = {
    none(): WplMaybe {
        return { some: false };
    },
    some(value: WplValue): WplMaybe {
        return { some: true, value };
    },
} as const;

/**
 * The seam between the interpreter and the sim (ADR-0024). The sim implements
 * one method per builtin declared in the `@Library` file; queries return plain
 * values or a tagged {@link WplMaybe}, actions commit a precondition-guarded
 * side-effect and return `undefined`. The interpreter depends only on this
 * interface, never on the concrete sim.
 *
 * Dispatch is by builtin name (`call(fn, args)`), so adding a builtin is "declare
 * it in the library + implement `call` for that name" with no interpreter change.
 */
export interface RobotContext {
    /**
     * Invoke a builtin by its declared name with already-evaluated arguments.
     *
     * @param fn the builtin's declared name (from the `@Library` file)
     * @param args the evaluated argument values, in declaration order
     * @returns the builtin's result: a value/Maybe for a query, `undefined` for
     * an action (a `Void` return)
     */
    call(fn: string, args: readonly WplValue[]): WplValue | undefined;
}

/** Thrown by an unresolved builtin or a malformed artifact node */
class InterpretError extends Error {
    constructor(message: string) {
        super(message);
        this.name = "InterpretError";
        Object.setPrototypeOf(this, InterpretError.prototype);
    }
}

/** Internal control-flow signal: stop this rule, fall through to the next. */
class YieldSignal {}
/** Internal control-flow signal: stop all rule evaluation for this tick. */
class DoneSignal {}

const YIELD = new YieldSignal();
const DONE = new DoneSignal();

/**
 * The per-arm runtime environment: `match` value-arm param bindings by name.
 * Scoped lexically to the arm (ADR-0006); the only runtime binding, since `let`
 * is inlined at compile time. A null-prototype record keyed by the param name.
 */
type Env = Record<string, WplValue>;

/**
 * Which rule owned a tick's evaluation, as reported by {@link runPolicy}. A
 * matched rule reports its (0-based) index and `description`; the mandatory
 * `default` floor reports `kind: "default"`; an early `done` before any rule's
 * body committed reports `kind: "none"`. The sim carries this on each robot so
 * the debug overlay can show the rule currently steering that robot (ADR-0024).
 */
export type PolicyDecision =
    | {
          readonly kind: "rule";
          readonly index: number;
          readonly description: string;
      }
    | { readonly kind: "default" }
    | { readonly kind: "none" };

/**
 * Run a compiled policy for one robot for one tick. Tries each rule's guard in
 * file order; the first true guard's body executes. `yield` falls through to the
 * next rule; `done` (or a body that runs to completion after acting) ends the
 * tick. If no rule guard matches — or every matched rule yielded — the `default`
 * floor runs.
 *
 * @param policy the compiled strategy artifact
 * @param ctx the robot's context (the sim's binding of the builtins)
 * @returns which rule owned this tick (for the debug overlay); `none` when a
 * `done` short-circuited evaluation before any rule body ran to completion
 */
export function runPolicy(policy: IrPolicy, ctx: RobotContext): PolicyDecision {
    // the rule whose body was most recently entered, so a `done` thrown from
    // deep inside a body still attributes the tick to that rule rather than
    // losing it as the signal unwinds past the loop.
    let entered:
        | { readonly index: number; readonly description: string }
        | undefined;
    try {
        for (let index = 0; index < policy.rules.length; index++) {
            const rule = policy.rules[index]!;
            const guard = evalExpr(rule.guard, ctx, emptyEnv());
            if (!asBool(guard, "rule guard")) {
                continue;
            }
            entered = { index, description: rule.description };
            try {
                execStmts(rule.body, ctx, emptyEnv());
                // body ran to completion without yielding: this rule owned the
                // tick (it may have acted or deliberately done nothing).
                return {
                    kind: "rule",
                    index,
                    description: rule.description,
                };
            } catch (signal) {
                if (signal instanceof YieldSignal) {
                    // fall through to the next rule in file order.
                    continue;
                }
                throw signal;
            }
        }
        // no rule guard matched (or all matched rules yielded): the floor runs.
        execStmts(policy.default.body, ctx, emptyEnv());
        return { kind: "default" };
    } catch (signal) {
        if (signal instanceof DoneSignal) {
            // early exit via `done`. Attribute the tick to the rule whose body
            // fired it; a `done` from the floor (no rule entered) has no owner.
            return entered !== undefined
                ? {
                      kind: "rule",
                      index: entered.index,
                      description: entered.description,
                  }
                : { kind: "none" };
        }
        throw signal;
    }
}

/** A fresh, empty runtime environment. */
function emptyEnv(): Env {
    return Object.create(null) as Env;
}

/** Execute a statement list top-to-bottom in the given environment. */
function execStmts(
    stmts: readonly IrStmt[],
    ctx: RobotContext,
    env: Env,
): void {
    for (const stmt of stmts) {
        execStmt(stmt, ctx, env);
    }
}

/**
 * Execute one statement. Actions and control-flow forms live here; `yield` and
 * `done` throw their internal signals for {@link runPolicy} to catch.
 */
function execStmt(stmt: IrStmt, ctx: RobotContext, env: Env): void {
    switch (stmt.kind) {
        case "call":
            // an action statement: evaluate args and dispatch; the return
            // (a Void action) is discarded.
            ctx.call(
                stmt.fn,
                stmt.args.map((a) => evalExpr(a, ctx, env)),
            );
            return;
        case "if": {
            const cond = evalExpr(stmt.cond, ctx, env);
            if (asBool(cond, "if condition")) {
                execStmts(stmt.stmts, ctx, env);
            } else if (stmt.else) {
                execStmts(stmt.else, ctx, env);
            }
            return;
        }
        case "match":
            execMatch(stmt, ctx, env);
            return;
        case "yield":
            throw YIELD;
        case "done":
            throw DONE;
        default: {
            const never: never = stmt;
            throw new InterpretError(
                `Unknown statement node: ${JSON.stringify(never)}`,
            );
        }
    }
}

/**
 * Execute a `match`: evaluate the scrutinee, and run the arm matching its tag.
 * The value arm binds the unwrapped value under the param name in a child
 * environment scoped to that arm (ADR-0006). A `Maybe` whose matched arm is
 * absent from the artifact is a no-op (validation requires the intended arms).
 */
function execMatch(
    stmt: Extract<IrStmt, { kind: "match" }>,
    ctx: RobotContext,
    env: Env,
): void {
    const scrutinee = evalExpr(stmt.expr, ctx, env);
    const maybe = asMaybe(scrutinee, "match expression");
    if (maybe.some) {
        if (stmt.value) {
            const armEnv: Env = Object.create(env) as Env;
            armEnv[stmt.value.param] = maybe.value;
            execStmts(stmt.value.body, ctx, armEnv);
        }
    } else {
        execStmts(stmt.none, ctx, env);
    }
}

/** Evaluate an expression to a runtime value. */
function evalExpr(expr: IrExpr, ctx: RobotContext, env: Env): WplValue {
    switch (expr.kind) {
        case "num":
            return expr.value;
        case "bool":
            return expr.value;
        case "param": {
            const value = env[expr.name];
            if (value === undefined) {
                throw new InterpretError(`Unbound match param '${expr.name}'`);
            }
            return value;
        }
        case "call": {
            const result = ctx.call(
                expr.fn,
                expr.args.map((a) => evalExpr(a, ctx, env)),
            );
            if (result === undefined) {
                // a Void builtin used in value position; the type checker forbids
                // this, so reaching it means an invalid artifact.
                throw new InterpretError(
                    `Builtin '${expr.fn}' returned no value in an expression`,
                );
            }
            return result;
        }
        case "not":
            return !asBool(evalExpr(expr.expr, ctx, env), "! operand");
        case "neg":
            return -asNumber(evalExpr(expr.expr, ctx, env), "- operand");
        case "bin":
            return evalBin(expr, ctx, env);
        default: {
            const never: never = expr;
            throw new InterpretError(
                `Unknown expression node: ${JSON.stringify(never)}`,
            );
        }
    }
}

/**
 * Evaluate a binary expression. Arithmetic and relational operators take numbers;
 * `and`/`or` take booleans and short-circuit; `==`/`!=` compare two operands of
 * the same (type-checked) type by value. Operand types are guaranteed by the
 * type checker, so the `as*` guards here only fire on a corrupt artifact.
 */
function evalBin(
    expr: Extract<IrExpr, { kind: "bin" }>,
    ctx: RobotContext,
    env: Env,
): WplValue {
    const op = expr.op;
    // short-circuit boolean operators evaluate the right operand lazily.
    if (op === "and") {
        const left = asBool(evalExpr(expr.left, ctx, env), "'and' operand");
        return left
            ? asBool(evalExpr(expr.right, ctx, env), "'and' operand")
            : false;
    }
    if (op === "or") {
        const left = asBool(evalExpr(expr.left, ctx, env), "'or' operand");
        return left
            ? true
            : asBool(evalExpr(expr.right, ctx, env), "'or' operand");
    }

    const left = evalExpr(expr.left, ctx, env);
    const right = evalExpr(expr.right, ctx, env);

    switch (op) {
        case "+":
            return (
                asNumber(left, "'+' operand") + asNumber(right, "'+' operand")
            );
        case "-":
            return (
                asNumber(left, "'-' operand") - asNumber(right, "'-' operand")
            );
        case "*":
            return (
                asNumber(left, "'*' operand") * asNumber(right, "'*' operand")
            );
        case "%":
            return (
                asNumber(left, "'%' operand") % asNumber(right, "'%' operand")
            );
        case "/":
            return (
                asNumber(left, "'/' operand") / asNumber(right, "'/' operand")
            );
        case "^":
            return (
                asNumber(left, "'^' operand") ** asNumber(right, "'^' operand")
            );
        case "<":
            return (
                asNumber(left, "'<' operand") < asNumber(right, "'<' operand")
            );
        case ">":
            return (
                asNumber(left, "'>' operand") > asNumber(right, "'>' operand")
            );
        case "<=":
            return (
                asNumber(left, "'<=' operand") <=
                asNumber(right, "'<=' operand")
            );
        case ">=":
            return (
                asNumber(left, "'>=' operand") >=
                asNumber(right, "'>=' operand")
            );
        case "==":
            return valueEquals(left, right);
        case "!=":
            return !valueEquals(left, right);
        default: {
            const never: never = op;
            throw new InterpretError(
                `Unknown binary operator: ${String(never)}`,
            );
        }
    }
}

/**
 * Compare two type-checked operands by value. Numbers and booleans compare
 * directly; opaque handles compare by their identity tag so `currentOrder()`
 * equality means "the same order". Maybes are not directly comparable in WPL
 * (they must be `match`ed first), so they never reach here under a valid artifact.
 */
function valueEquals(a: WplValue, b: WplValue): boolean {
    if (isHandle(a) && isHandle(b)) {
        return a.__handle === b.__handle;
    }
    return a === b;
}

/** Narrow a value to a boolean or fail (a corrupt artifact / context bug). */
function asBool(v: WplValue, where: string): boolean {
    if (typeof v !== "boolean") {
        throw new InterpretError(`Expected a boolean for ${where}`);
    }
    return v;
}

/** Narrow a value to a number or fail (a corrupt artifact / context bug). */
function asNumber(v: WplValue, where: string): number {
    if (typeof v !== "number") {
        throw new InterpretError(`Expected a number for ${where}`);
    }
    return v;
}

/** Narrow a value to a tagged Maybe or fail (a corrupt artifact / context bug). */
function asMaybe(v: WplValue, where: string): WplMaybe {
    if (typeof v !== "object" || v === null || !("some" in v)) {
        throw new InterpretError(`Expected a Maybe for ${where}`);
    }
    return v as WplMaybe;
}

/** @returns true when a value is an opaque domain handle. */
function isHandle(v: WplValue): v is WplHandle {
    return typeof v === "object" && v !== null && "__handle" in v;
}
