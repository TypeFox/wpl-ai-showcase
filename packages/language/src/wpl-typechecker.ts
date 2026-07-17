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
    if (expected !== actual) {
        throw fail(
            node,
            `Expected type '${expected}', but received type '${actual}'`,
        );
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
        case "-":
        case "<":
        case ">":
        case "<=":
        case ">=": {
            expectType(expr.left, t1, PrimitiveTypes.Number);
            expectType(expr.right, t2, PrimitiveTypes.Number);
            return PrimitiveTypes.Number;
        }

        case "!=":
        case "==": {
            // just have to be the same type
            expectType(expr.left, t1, t2);
            return t1;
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

function tc_LetDecl(ld: AST.LetDecl): LanguageType {
    // retrieve the type annotation's declaration
    const t1 = decodeAnnotation(ld.typeAnnotation);
    const t2 = tc(ld.expr);

    // ensure this types agree
    expectType(ld, t1, t2);

    return t1;
}

/**
 * Typechecks a given node
 * @param node
 * @returns
 */
function tc(node: AstNode): LanguageType {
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
 * TFPass: Good check
 * TCFail: Outright failure
 */
export type TCResult = TCPass | TCFail;

export function isPass(o: unknown): o is TCPass {
    // rework as a prototype check
    return o instanceof Object && !!(o as { type: unknown })["type"];
}

/**
 * Resulting language type of a check
 */
export interface TCPass {
    type: LanguageType;
}

/**
 * Type check this AST node according to our encoded rules
 * Builds upon previous type checking results, weakly caching computed types wrt their nodes.
 * A tc failure will unwind the check, and only return the failure.
 * A tc error will throw an exception where we cannot proceed, such as for an checking a node type without an associated rule.
 *
 * @throws When we encounter a node for which we don't have a registered rule to type check
 */
export function typecheck(node: AstNode): TCResult {
    try {
        return { type: tc(node) };
    } catch (e) {
        if (isFail(e)) {
            // return as a failure here
            return e;
        } else {
            // continue rethrowing for other cases
            throw e;
        }
    }
}
