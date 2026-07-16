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
        this.name = 'TCError';
        if (code) {
            this.code = code;
        }
        Object.setPrototypeOf(this, TCError.prototype);
    }
}

/**
 * Types embedded in the language
 */
enum LanguageType {
    Number,
    Bool,
    Target,
    Item,
    Order,
    Void
}

/**
 * Type checking results
 * TFPass: Good check
 * TCFail: Outright failure
 */
export type TCResult = TCPass | TCFail;

/**
 * Resulting language type of a check
 */
export interface TCPass {
    type: LanguageType;
}

/**
 * Associated node where the failure was recorded
 */
export interface TCFail {
    node: AstNode;
    error: string;
}

/**
 * Create a tc pass with the resulting type
 */
function pass(t: LanguageType): TCPass {
    return {
        type: t
    };
}

/**
 * Create a tc failure associated with a given AST node
 */
function fail(node: AstNode, error: string): TCFail {
    return {
        node,
        error
    };
}

type TCRule = (node: AstNode) => TCResult;

export function isPass(o: unknown): o is TCPass {
    // rework as a prototype check
    return (o instanceof Object && !!(o as { type: unknown })['type']);
}

export function isFail(o: unknown): o is TCFail {
    return !isPass(o);
}

/**
 * Type Env
 * Where N = TS Node Types (i.e. LanguageAstType)
 * And L = Language Types
 */
interface TypeEnv {
    /**
     * Types we have in our env
     */
    types: LanguageType[],

    /**
     * Computed Types
     * Given nodes that have a given type computed
     */
    computed: WeakMap<AstNode, TCResult>;

    /**
     * Rule mapping. For registering 
     */
    rules: Map<string, TCRule>;
}


const typeEnv: TypeEnv = {
    types: [
        LanguageType.Number,
        LanguageType.Bool,
        LanguageType.Target,
        LanguageType.Item,
        LanguageType.Order,
        LanguageType.Void
    ],

    computed: new Map(),

    rules: new Map([
        [
            AST.BinExpr.$type,
            tc_BinExpr
        ],
        [
            AST.LiteralNum.$type,
            tc_LiteralNum
        ],
        [
            AST.LiteralBool.$type,
            tc_LiteralBool
        ],
        [
            AST.LetDecl.$type,
            tc_LetDecl
        ]
    ]) as Map<string, TCRule>
};

function unreachable(_u: never) {}

/**
 * Ensure an expected type is what we actually got
 */
function expectType(node: AstNode, expected: LanguageType, actual: LanguageType): TCResult {
    if (expected === actual) {
        return pass(actual);
    } else {
        return fail(node, `Expected type '${expected}', but received type '${actual}'`);
    }
}

/**
 * Type check a binary expr
 * @param expr 
 * @returns 
 */
function tc_BinExpr(expr: AST.BinExpr): TCResult {
    const t1 = tc(expr.left);

    if (isFail(t1)) {
        return t1;
    }

    const t2 = tc(expr.right);

    if (isFail(t2)) {
        return t2;
    }

    const op = expr.operator;

    switch (op) {
        case '^':
        case '*':
        case '/':
        case '+':
        case '-':
        case '<':
        case '>':
        case '<=':
        case '>=': {
            const c1 = expectType(expr.left, t1.type, LanguageType.Number);
            if (isFail(c1)) {
                return c1;
            }

            const c2 = expectType(expr.right, t2.type, LanguageType.Number);
            if (isFail(c2)) {
                return c2;
            }

            return pass(LanguageType.Number);
        }

        case '!=':
        case '==': {
            // just have to be the same type
            const c1 = expectType(expr.left, t1.type, t2.type);
            if (isFail(c1)) {
                return c1;
            }
            return pass(c1.type);
        }

        case 'and':
        case 'or': {
            const c1 = expectType(expr.left, t1.type, LanguageType.Bool);
            if (isFail(c1)) {
                return c1;
            }

            const c2 = expectType(expr.right, t2.type, LanguageType.Bool);
            if (isFail(c2)) {
                return c2;
            }

            return pass(LanguageType.Bool);
        }

        default:
            unreachable(op);
    }

    if (t1 !== t2) {
        return fail(expr, "Failed to typecheck binary expression");
    }

    return pass(LanguageType.Number);
}

function tc_LiteralNum(): TCResult {
    return pass(LanguageType.Number);
}

function tc_LiteralBool(): TCResult {
    return pass(LanguageType.Bool);
}

function tc_LetDecl(ld: AST.LetDecl): TCResult {
    const typ = ld.typeAnnotation.typeDecl.ref;
    if (!typ) {
        return fail(ld.typeAnnotation, "Unable to check let declaration");
    }

    // TODO pickup from here
    if (AST.isMaybeType(typ)) {

    } else {
        // primitive

    }
}

/**
 * Typechecks a given node
 * @param node 
 * @returns 
 */
function tc(node: AstNode): TCResult {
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
 * Type check this AST node according to our encoded rules
 * Doesn't reset the graph, so we can build upon previous type checking results
 * 
 * @throws When we encounter a node for which we don't have a registered rule to type check
 */
export function typecheck(node: AstNode): TCResult {
    return tc(node);
}