/**
 * WPL -> JSON strategy artifact compiler (ADR-0024).
 *
 * Lowers the linked Langium AST into a self-contained, AST-shaped JSON tree that
 * the sim's tree-walking interpreter executes (`execStmt`/`evalExpr`). The
 * lowering is near-1:1 with the grammar, with two deliberate simplifications:
 *
 *  - **Zero cross-references.** Nothing in the emitted tree is a Langium
 *    `Reference`. `Call` nodes carry the resolved function *name* as a plain
 *    string; `let` bindings are inlined (their `Ref`s substituted with the
 *    bound expression tree and the `LetDecl` dropped); the only runtime binding
 *    left is a `match` value-arm param, emitted as `{ kind: 'param', name }` and
 *    resolved against the interpreter's per-arm environment by string key. The
 *    artifact is therefore serializable and executable without the linker or any
 *    scope tracking.
 *  - **Flattened `elseif` chains.** The grammar nests `if`/`elseif`/`else` as a
 *    recursive `ElseIf` chain; we lower it to a plain `{ stmts, else? }` where the
 *    `else` branch is either the terminal `else` block or the next `if` node.
 *
 * Inlining `let` is semantics-preserving: `let` bindings are a source-authoring
 * convenience, and queries are pure ambient reads (ADR-0024), so duplicating a
 * query across inlined uses only recomputes a cheap value with no observable
 * change. The compiler assumes the document has already been parsed, linked, and
 * type-checked; it does not re-validate.
 */

import type {
    Arg,
    BinExpr,
    Branch,
    Call,
    ElseIf,
    Expr,
    LetDecl,
    Match,
    Policy,
    Ref,
    Rule,
    Stmt,
} from "./generated/ast.js";
import {
    isBinExpr,
    isBranch,
    isCall,
    isDone,
    isLetDecl,
    isLiteralBool,
    isLiteralNum,
    isMatch,
    isNegationExpr,
    isNegativeExpr,
    isRef,
    isYield,
} from "./generated/ast.js";

/** Binary operators, carried through verbatim from the grammar. */
export type IrBinOp = BinExpr["operator"];

/**
 * A lowered expression node. Every leaf is either a literal value, a resolved
 * builtin call, or a `match`-arm param lookup — no cross-references remain.
 */
export type IrExpr =
    | { readonly kind: "num"; readonly value: number }
    | { readonly kind: "bool"; readonly value: boolean }
    | {
          readonly kind: "bin";
          readonly op: IrBinOp;
          readonly left: IrExpr;
          readonly right: IrExpr;
      }
    | { readonly kind: "not"; readonly expr: IrExpr }
    | { readonly kind: "neg"; readonly expr: IrExpr }
    | {
          readonly kind: "call";
          readonly fn: string;
          readonly args: readonly IrExpr[];
      }
    | { readonly kind: "param"; readonly name: string };

/**
 * A lowered statement node. Uniform `call` dispatch means an action statement is
 * shaped exactly like a call expression; the interpreter's `RobotContext`
 * implementation decides whether a given `fn` reads state or commits an effect.
 */
export type IrStmt =
    | {
          readonly kind: "call";
          readonly fn: string;
          readonly args: readonly IrExpr[];
      }
    | {
          readonly kind: "if";
          readonly cond: IrExpr;
          readonly stmts: readonly IrStmt[];
          readonly else?: readonly IrStmt[];
      }
    | {
          readonly kind: "match";
          readonly expr: IrExpr;
          readonly none: readonly IrStmt[];
          readonly value?: {
              readonly param: string;
              readonly body: readonly IrStmt[];
          };
      }
    | { readonly kind: "yield" }
    | { readonly kind: "done" };

/** A lowered rule: a guard plus a statement body, evaluated in file order. */
export interface IrRule {
    readonly description: string;
    readonly guard: IrExpr;
    readonly body: readonly IrStmt[];
}

/**
 * The compiled strategy artifact — the JSON the sim tree-walks each tick. The
 * live artifact is swapped atomically on a successful apply (ADR-0024); the sim
 * caches this object and pays no compile cost per tick.
 */
export interface IrPolicy {
    readonly rules: readonly IrRule[];
    /** The mandatory `default` floor rule; always runs when reached, cannot yield. */
    readonly default: { readonly body: readonly IrStmt[] };
}

/** Thrown when lowering hits a node it cannot resolve (an unlinked/invalid AST). */
export class CompileError extends Error {
    constructor(message: string) {
        super(message);
        this.name = "CompileError";
        Object.setPrototypeOf(this, CompileError.prototype);
    }
}

/**
 * The inlining environment: maps a resolved `LetDecl` to the lowered expression
 * tree it binds, so a let-`Ref` is substituted with that tree. Keyed by node
 * identity (not name) so lexical shadowing across scopes stays correct. A plain
 * object stack would also work; a `Map` keyed by the AST node is simplest given
 * the linker has already resolved every `Ref` to its exact declaration.
 */
type LetEnv = Map<LetDecl, IrExpr>;

/**
 * Compile a linked, type-checked policy document into the JSON strategy
 * artifact. The policy must be a rules file (not an `@Library`), with a
 * `defaultRule` present — both are guaranteed by validation before apply.
 *
 * @param policy the linked Policy AST root
 * @returns the self-contained JSON strategy artifact
 * @throws CompileError if the AST is unlinked or missing its default rule
 */
export function compilePolicy(policy: Policy): IrPolicy {
    if (policy.isLibrary) {
        throw new CompileError(
            "Cannot compile an @Library document to a strategy",
        );
    }
    if (!policy.defaultRule) {
        throw new CompileError("Policy is missing its required default rule");
    }

    const rules = policy.rules.map((rule) => compileRule(rule));
    const defaultBody = compileStmts(policy.defaultRule.stmts, new Map());
    return { rules, default: { body: defaultBody } };
}

/** Lower a single rule (guard + body) with a fresh, empty inlining env. */
function compileRule(rule: Rule): IrRule {
    const env: LetEnv = new Map();
    return {
        description: rule.description,
        guard: compileExpr(rule.guard, env),
        body: compileStmts(rule.stmts, env),
    };
}

/**
 * Lower a statement list. `let` declarations are consumed here: each binds its
 * lowered expression into the env for subsequent statements and emits nothing,
 * so `LetDecl` never reaches the artifact. The env is threaded left-to-right so
 * a later `let` may reference an earlier one.
 */
function compileStmts(stmts: readonly Stmt[], env: LetEnv): IrStmt[] {
    const out: IrStmt[] = [];
    for (const stmt of stmts) {
        if (isLetDecl(stmt)) {
            // inline: record the bound expression tree; emit no statement.
            env.set(stmt, compileExpr(stmt.expr, env));
            continue;
        }
        out.push(compileStmt(stmt, env));
    }
    return out;
}

/** Lower a single non-`let` statement. */
function compileStmt(stmt: Stmt, env: LetEnv): IrStmt {
    if (isCall(stmt)) {
        return compileCall(stmt, env);
    }
    if (isBranch(stmt)) {
        return compileBranch(stmt, env);
    }
    if (isMatch(stmt)) {
        return compileMatch(stmt, env);
    }
    if (isYield(stmt)) {
        return { kind: "yield" };
    }
    if (isDone(stmt)) {
        return { kind: "done" };
    }
    throw new CompileError(`Cannot lower statement of type '${stmt.$type}'`);
}

/**
 * Lower an `if`/`elseif`/`else` chain into a flat `{ cond, stmts, else? }`. The
 * grammar nests continuations as a recursive `ElseIf` chain; a bare `else` (no
 * `cond`) terminates it as the final `else` block, while an `elseif` becomes the
 * `else` branch holding the next lowered `if`.
 */
function compileBranch(branch: Branch, env: LetEnv): IrStmt {
    const node: IrStmt = {
        kind: "if",
        cond: compileExpr(branch.cond, env),
        stmts: compileStmts(branch.stmts, env),
        ...(branch.elseif ? { else: compileElseIf(branch.elseif, env) } : {}),
    };
    return node;
}

/** Lower an else-if continuation into the `else` branch's statement list. */
function compileElseIf(elseif: ElseIf, env: LetEnv): IrStmt[] {
    // a bare `else` has no condition: its body is the terminal else block.
    if (!elseif.cond) {
        return compileStmts(elseif.stmts, env);
    }
    // an `elseif` lowers to a single nested `if` living in the `else` branch.
    const nested: IrStmt = {
        kind: "if",
        cond: compileExpr(elseif.cond, env),
        stmts: compileStmts(elseif.stmts, env),
        ...(elseif.elseif ? { else: compileElseIf(elseif.elseif, env) } : {}),
    };
    return [nested];
}

/**
 * Lower a `match`. Each arm gets its own lowered body from its own statement
 * array (`noneStmts`/`valueStmts`). The value arm binds its param by name into a
 * fresh env scoped to that arm — a `match` param is the one binding that cannot
 * be inlined (its value is produced by unwrapping the Maybe at runtime).
 */
function compileMatch(match: Match, env: LetEnv): IrStmt {
    const expr = compileExpr(match.expr, env);
    const none = compileStmts(match.noneStmts, env);
    if (match.value && match.param) {
        // the param is a runtime binding, not inlinable; the arm body is lowered
        // in a child env so nested `let`s can still reference it and outer lets.
        const armEnv: LetEnv = new Map(env);
        const body = compileStmts(match.valueStmts, armEnv);
        return {
            kind: "match",
            expr,
            none,
            value: { param: match.param.name, body },
        };
    }
    return { kind: "match", expr, none };
}

/** Lower an expression node. */
function compileExpr(expr: Expr, env: LetEnv): IrExpr {
    // a parenthesized guard `( ... )` parses to a bare `Expr` wrapper node whose
    // sole `expr` child is the grouped expression (the grammar's paren rule has
    // no inferred action). Parentheses are pure grouping — unwrap and lower the
    // inner expression so precedence is preserved without an extra IR node.
    if (expr.$type === "Expr") {
        return compileExpr(expr.expr, env);
    }
    if (isLiteralNum(expr)) {
        return { kind: "num", value: expr.num };
    }
    if (isLiteralBool(expr)) {
        return { kind: "bool", value: expr.bool };
    }
    if (isBinExpr(expr)) {
        return {
            kind: "bin",
            op: expr.operator,
            left: compileExpr(expr.left, env),
            right: compileExpr(expr.right, env),
        };
    }
    if (isNegationExpr(expr)) {
        return { kind: "not", expr: compileExpr(expr.expr, env) };
    }
    if (isNegativeExpr(expr)) {
        return { kind: "neg", expr: compileExpr(expr.expr, env) };
    }
    if (isCall(expr)) {
        return compileCall(expr, env);
    }
    if (isRef(expr)) {
        return compileRef(expr, env);
    }
    throw new CompileError(`Cannot lower expression of type '${expr.$type}'`);
}

/**
 * Lower a reference. A let-`Ref` is substituted with its inlined expression
 * tree (looked up by the resolved declaration node); a `match`-param `Ref`
 * becomes a named runtime lookup. Any other referenceable is unexpected.
 */
function compileRef(ref: Ref, env: LetEnv): IrExpr {
    const decl = ref.ref.ref;
    if (!decl) {
        throw new CompileError(`Unresolved reference '${ref.ref.$refText}'`);
    }
    if (isLetDecl(decl)) {
        const inlined = env.get(decl);
        if (!inlined) {
            throw new CompileError(
                `let binding '${decl.name}' referenced before it was bound`,
            );
        }
        return inlined;
    }
    // the only other Referenceable is a match ParamDecl: a runtime env lookup.
    return { kind: "param", name: decl.name };
}

/** Lower a call, resolving the FunctionDecl reference to its declared name. */
function compileCall(
    call: Call,
    env: LetEnv,
): { kind: "call"; fn: string; args: IrExpr[] } {
    const fnDecl = call.call.ref;
    if (!fnDecl) {
        throw new CompileError(
            `Unresolved function call '${call.call.$refText}'`,
        );
    }
    return {
        kind: "call",
        fn: fnDecl.name,
        args: call.args.map((arg: Arg) => compileExpr(arg.value, env)),
    };
}
