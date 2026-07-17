/**
 * WPL TypeChecker
 * Supports type checking independent statements,
 * and collecting errors to be handled later on.
 */

import type { AstNode } from "langium";
import * as AST from "./generated/ast.js";

/**
 * TC failure error
 * I.e. typechecking hit an abnormal non-recoverable case,
 * such as trying to type check a node that we never had logic to handle
 */
export class TCError extends Error {
    public code?: number;
    constructor(message: string, code?: number) {
        super(message);
        this.name = "TCError";
        if (code) {
            this.code = code;
        }
        Object.setPrototypeOf(this, TCError.prototype);
    }
}

/**
 * Language types we support
 */
type LanguageType = PrimitiveLanguageType | MaybeLanguageType;

/**
 * Primitive types
 */
type PrimitiveLanguageType = {
    $type: "Number" | "Bool" | "Target" | "Item" | "Order" | "Void";
};

/**
 * Upfront primitive types, for easy access
 */
const PrimitiveTypes: Record<PrimitiveLanguageType["$type"], LanguageType> = {
    Number: { $type: "Number" },
    Bool: { $type: "Bool" },
    Target: { $type: "Target" },
    Item: { $type: "Item" },
    Order: { $type: "Order" },
    Void: { $type: "Void" },
};

/**
 * Maybe types, which can only be based on primitives (no nested maybes)
 */
type MaybeLanguageType = {
    $type: "Maybe";
    baseType: LanguageType;
};

/**
 * Associated node where the failure was recorded
 */
export interface TCFail {
    node: AstNode;
    error: string;
}

/**
 * Returns a tc failure associated with a given AST node.
 * Expected that this is called from `typecheck`, which will handle and report failures
 */
function fail(node: AstNode, error: string): TCFail {
    return {
        node,
        error,
    };
}

type TCRule = (node: AstNode) => LanguageType;

export function isFail(o: unknown): o is TCFail {
    return o instanceof Object && !!(o as { node: unknown })["node"];
}

/**
 * Type Env
 * Where N = TS Node Types (i.e. LanguageAstType)
 * And L = Language Types
 */
interface TypeEnv {
    /**
     * Nominal types we have in our env.
     */
    types: Map<string, LanguageType>;

    /**
     * Computed Types
     * Given nodes that have a given type computed
     */
    computed: WeakMap<AstNode, LanguageType>;

    /**
     * Rule mapping. For registering
     */
    rules: Map<string, TCRule>;
}

/**
 * Default type env, pre-configured w/ primitives & rules.
 * But computed types are empty by default, until we start type checking
 */
const typeEnv: TypeEnv = {
    types: new Map([
        ["Number", PrimitiveTypes.Number],
        ["Bool", PrimitiveTypes.Bool],
        ["Target", PrimitiveTypes.Target],
        ["Item", PrimitiveTypes.Item],
        ["Order", PrimitiveTypes.Order],
        ["Void", PrimitiveTypes.Void],
    ]),

    computed: new Map(),

    rules: new Map([
        [AST.BinExpr.$type, tc_BinExpr as TCRule],
        [AST.LiteralNum.$type, tc_LiteralNum as TCRule],
        [AST.LiteralBool.$type, tc_LiteralBool as TCRule],
        [AST.LetDecl.$type, tc_LetDecl as TCRule],
        [AST.Call.$type, tc_Call as TCRule],
        [AST.Ref.$type, tc_Ref as TCRule],
        [AST.Rule.$type, tc_Rule as TCRule],
        [AST.Branch.$type, tc_Branch as TCRule],
        [AST.ElseIf.$type, tc_ElseIf as TCRule],
        [AST.Match.$type, tc_Match as TCRule],
        [AST.NegationExpr.$type, tc_NegationExpr as TCRule],
        [AST.NegativeExpr.$type, tc_NegativeExpr as TCRule],
    ]),
};

function unreachable(_u: never) {}

/**
 * Ensure an expected type is what we actually got
 *
 * @throws A TCFail when we don't match up as expected
 */
function expectType(
    node: AstNode,
    expected: LanguageType,
    actual: LanguageType,
): void {
    if (!cmp(expected, actual)) {
        throw fail(
            node,
            `Expected type '${print(expected)}', but received type '${print(actual)}'`,
        );
    }
}

/**
 * Compares language types
 */
function cmp(t1: LanguageType, t2: LanguageType): boolean {
    if (t1.$type === "Maybe") {
        if (t2.$type !== "Maybe") {
            return false;
        }
        const m1 = t1.$type === t2.$type;
        const m2 = t1.baseType.$type === t2.baseType.$type;
        return m1 && m2;
    } else {
        return t1.$type === t2.$type;
    }
}

/**
 * Converts a language type into its string equivalent, for errors & logging
 */
function print(lt: LanguageType): string {
    if (lt.$type === "Maybe") {
        return `Maybe<${lt.baseType.$type}>`;
    } else {
        return lt.$type;
    }
}

/**
 * Type check a binary expr
 * @param expr
 * @returns
 */
function tc_BinExpr(expr: AST.BinExpr): LanguageType {
    const t1 = tc(expr.left);
    const t2 = tc(expr.right);
    const op = expr.operator;

    switch (op) {
        case "^":
        case "*":
        case "/":
        case "+":
        case "-": {
            // arithmetic: numbers in, number out
            expectType(expr.left, t1, PrimitiveTypes.Number);
            expectType(expr.right, t2, PrimitiveTypes.Number);
            return PrimitiveTypes.Number;
        }

        case "<":
        case ">":
        case "<=":
        case ">=": {
            // relational: numbers in, boolean out
            expectType(expr.left, t1, PrimitiveTypes.Number);
            expectType(expr.right, t2, PrimitiveTypes.Number);
            return PrimitiveTypes.Bool;
        }

        case "!=":
        case "==": {
            // equality: operands must agree, result is a boolean
            expectType(expr.left, t1, t2);
            return PrimitiveTypes.Bool;
        }

        case "and":
        case "or": {
            expectType(expr.left, t1, PrimitiveTypes.Bool);
            expectType(expr.right, t2, PrimitiveTypes.Bool);

            return PrimitiveTypes.Bool;
        }

        default:
            unreachable(op);
    }

    if (t1 !== t2) {
        throw fail(expr, "Failed to typecheck binary expression");
    }

    return PrimitiveTypes.Number;
}

function tc_LiteralNum(): LanguageType {
    return PrimitiveTypes.Number;
}

function tc_LiteralBool(): LanguageType {
    return PrimitiveTypes.Bool;
}

/**
 * Type check a boolean negation (`!expr`).
 * The operand must be a boolean, and the result is a boolean.
 */
function tc_NegationExpr(expr: AST.NegationExpr): LanguageType {
    const t = tc(expr.expr);
    expectType(expr.expr, PrimitiveTypes.Bool, t);
    return PrimitiveTypes.Bool;
}

/**
 * Type check an arithmetic negation (`-expr`).
 * The operand must be a number, and the result is a number.
 */
function tc_NegativeExpr(expr: AST.NegativeExpr): LanguageType {
    const t = tc(expr.expr);
    expectType(expr.expr, PrimitiveTypes.Number, t);
    return PrimitiveTypes.Number;
}

/**
 * Decodes a type annotation into a language type
 * @param ta
 */
function decodeAnnotation(ta: AST.TypeAnnotation): LanguageType {
    if (AST.isMaybeType(ta)) {
        const typDecl = ta.maybeTypeDecl.ref;
        if (!typDecl) {
            throw new TCError(
                "Unable to resolve primitive type reference of maybe type when decoding annotation",
            );
        }
        const baseType = decodePrimitiveType(typDecl);
        return {
            $type: "Maybe",
            baseType,
        };
    } else {
        // primitive
        const typeDecl = ta.primTypeDecl.ref;
        if (!typeDecl) {
            throw new TCError(
                "Unable to resolve primitive type reference when decoding annotation",
            );
        }
        return decodePrimitiveType(typeDecl);
    }
}

/**
 * Decodes a primitive type into a language type
 *
 * @throws When an unrecognized primitive type is encountered (i.e. one we've not accounted for upfront here)
 */
function decodePrimitiveType(td: AST.PrimitiveTypeDecl): LanguageType {
    const typeName = td.name;
    const type = typeEnv.types.get(typeName);
    if (type) {
        return type;
    } else {
        throw new TCError(`Unrecognized primitive type received '${typeName}'`);
    }
}

/**
 * Asserts the given language type is non-void (such as for let decls, and call args)
 *
 * @throws When a void type is given
 */
function assertNonVoid(node: AstNode, lt: LanguageType): void {
    if (cmp(lt, PrimitiveTypes.Void)) {
        throw fail(node, "Cannot create a value of type 'Void'");
    }
}

function tc_LetDecl(ld: AST.LetDecl): LanguageType {
    // retrieve the type annotation's declaration
    const t1 = decodeAnnotation(ld.typeAnnotation);
    assertNonVoid(ld.typeAnnotation, t1);

    const t2 = tc(ld.expr);

    // ensure this types agree
    expectType(ld, t1, t2);

    return t1;
}

/**
 * Type check a function call.
 * Resolves the referenced function declaration, checks the arg count and
 * each arg's type against the corresponding parameter, then yields the
 * function's declared return type.
 */
function tc_Call(call: AST.Call): LanguageType {
    // resolve the referenced function declaration
    const fnDecl = call.call.ref;
    if (!fnDecl) {
        throw new TCError(
            "Unable to resolve function declaration reference when type checking call",
        );
    }

    // arity must match: no varargs / optional params in WPL
    if (call.args.length !== fnDecl.params.length) {
        throw fail(
            call,
            `Function '${fnDecl.name}' expects ${fnDecl.params.length} argument(s), but received ${call.args.length}`,
        );
    }

    // check each arg against its corresponding parameter type
    for (let i = 0; i < fnDecl.params.length; i++) {
        const param = fnDecl.params[i];
        const arg = call.args[i];
        const paramType = decodeAnnotation(param.typeName);
        const argType = tc(arg.value);
        assertNonVoid(arg.value, argType);
        expectType(arg, paramType, argType);
    }

    // the call evaluates to the function's declared return type
    return decodeAnnotation(fnDecl.returnType);
}

/**
 * Type check a reference to a variable or parameter.
 * Resolves the referenced declaration (a LetDecl or ParamDecl) and yields
 * its declared type from the corresponding annotation.
 */
function tc_Ref(ref: AST.Ref): LanguageType {
    // resolve the referenced declaration
    const decl = ref.ref.ref;
    if (!decl) {
        throw new TCError(
            "Unable to resolve variable or parameter reference when type checking ref",
        );
    }

    // both referenceable forms carry a type annotation, just under different props
    // a bit of a shortcut
    if (AST.isLetDecl(decl)) {
        return decodeAnnotation(decl.typeAnnotation);
    } else {
        return decodeAnnotation(decl.typeName);
    }
}

/**
 * Type check a policy rule.
 * The guard is a condition, so it must be a boolean expression.
 * A rule is not itself an expression; we report its guard's type.
 */
function tc_Rule(rule: AST.Rule): LanguageType {
    const guardType = tc(rule.guard);
    expectType(rule.guard, PrimitiveTypes.Bool, guardType);
    return PrimitiveTypes.Bool;
}

/**
 * Type check a branch (`if`).
 * The condition must be a boolean expression.
 */
function tc_Branch(branch: AST.Branch): LanguageType {
    const condType = tc(branch.cond);
    expectType(branch.cond, PrimitiveTypes.Bool, condType);
    return PrimitiveTypes.Bool;
}

/**
 * Type check an else-if continuation.
 * The `elseif` leg carries a condition (which must be boolean); the bare
 * `else` leg has none, so there is nothing to check there.
 */
function tc_ElseIf(elseif: AST.ElseIf): LanguageType {
    if (!elseif.cond) {
        // plain `else`, no condition to type check
        return PrimitiveTypes.Void;
    }
    const condType = tc(elseif.cond);
    expectType(elseif.cond, PrimitiveTypes.Bool, condType);
    return PrimitiveTypes.Bool;
}

/**
 * Type check a match statement.
 * The matched expression must be a Maybe, and the `value` leg's bound
 * parameter must be declared as the Maybe's unwrapped base type.
 * The match itself does not produce a value.
 */
function tc_Match(match: AST.Match): LanguageType {
    const exprType = tc(match.expr);
    if (exprType.$type !== "Maybe") {
        throw fail(
            match.expr,
            `Expected a Maybe type to match on, but received type '${print(exprType)}'`,
        );
    }

    // the `value(param)` leg unwraps the Maybe: its param must be the base type
    if (match.value && match.param) {
        const paramType = decodeAnnotation(match.param.typeName);
        expectType(match.param, exprType.baseType, paramType);
    }

    return PrimitiveTypes.Void;
}

/**
 * Typechecks a given node
 * @param node
 * @returns
 */
function tc(node: AstNode): LanguageType {
    // a missing node is a hole in an incomplete AST (normal while the user is
    // mid-edit — the parser already reports the syntax error). Bail with a
    // TCError rather than dereferencing undefined so validation cannot crash.
    if (!node) {
        throw new TCError("Cannot type check a missing node");
    }

    const cached = typeEnv.computed.get(node);
    if (cached) {
        return cached;
    }

    const rule = typeEnv.rules.get(node.$type);
    if (rule) {
        const result = rule(node);
        typeEnv.computed.set(node, result);
        return result;
    } else {
        // unable to type check this node
        throw new TCError("Unable to type check node of type: " + node.$type);
    }
}

/**
 * Type checking results returned to the caller
 * TCPass: good check, carries the inferred type
 * TCFail: a real type mismatch, carries the offending node + message
 * TCSkip: could not type check this subtree (incomplete AST / unhandled node);
 *         not an error to report — the parser covers the underlying problem
 */
export type TCResult = TCPass | TCFail | TCSkip;

/** Result when a subtree could not be type checked and was skipped. */
export interface TCSkip {
    skipped: true;
}

export function isPass(o: unknown): o is TCPass {
    // rework as a prototype check
    return o instanceof Object && !!(o as { type: unknown })["type"];
}

export function isSkip(o: unknown): o is TCSkip {
    return o instanceof Object && (o as { skipped?: unknown }).skipped === true;
}

/**
 * Resulting language type of a check
 */
export interface TCPass {
    type: LanguageType;
}

/**
 * Type check this AST node according to our encoded rules.
 * Builds upon previous type checking results, weakly caching computed types wrt their nodes.
 * A TCFail (a real type mismatch) unwinds the check and is returned so the
 * caller can report it as a diagnostic.
 * A TCError (we cannot proceed — a missing node in an incomplete AST, or a node
 * type with no registered rule) is swallowed and reported as "no result": the
 * subtree simply isn't type-checked. Incomplete ASTs are the norm during live
 * editing and the parser already surfaces the underlying syntax error, so a
 * TCError must never crash the validation pass.
 */
export function typecheck(node: AstNode): TCResult {
    try {
        return { type: tc(node) };
    } catch (e) {
        if (isFail(e)) {
            // a real type mismatch — return it so the caller reports it.
            return e;
        }
        if (e instanceof TCError) {
            // cannot type check this subtree; skip rather than crash.
            return { skipped: true };
        }
        // anything else is a genuine bug — let it surface.
        throw e;
    }
}
