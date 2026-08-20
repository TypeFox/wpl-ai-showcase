import { beforeAll, describe, expect, test } from "vitest";
import { EmptyFileSystem, type LangiumDocument } from "langium";
import { parseHelper } from "langium/test";
import type { IrPolicy, IrStmt, Policy } from "wpl-language";
import { compilePolicy, createWplServices } from "wpl-language";

let parse: ReturnType<typeof parseHelper<Policy>>;

beforeAll(async () => {
    // the builtin @Library is loaded by the workspace manager, so builtin fn/type
    // refs resolve during linking.
    const services = createWplServices(EmptyFileSystem);
    await services.shared.workspace.WorkspaceManager.initializeWorkspace([]);
    parse = parseHelper<Policy>(services.Wpl);
});

/** Parse a source, assert it linked cleanly, and lower it to the artifact. */
async function compile(src: string): Promise<IrPolicy> {
    const doc = (await parse(src)) as LangiumDocument<Policy>;
    const errors = doc.parseResult.parserErrors;
    if (errors.length > 0) {
        throw new Error(
            `parser errors: ${errors.map((e) => e.message).join(", ")}`,
        );
    }
    return compilePolicy(doc.parseResult.value);
}

describe("compiler", () => {
    test("resolves call fn to its declared name and lowers args", async () => {
        const ir = await compile(`
            rule "charge low" when currentCharge() < 0.3 { charge() }
            default { done }
        `);
        expect(ir.rules).toHaveLength(1);
        const rule = ir.rules[0]!;
        expect(rule.description).toBe("charge low");
        expect(rule.guard).toEqual({
            kind: "bin",
            op: "<",
            left: { kind: "call", fn: "currentCharge", args: [] },
            right: { kind: "num", value: 0.3 },
        });
        expect(rule.body).toEqual([{ kind: "call", fn: "charge", args: [] }]);
    });

    test("resolves modulo without issue", async () => {
        const ir = await compile(`
            rule "stock" when (robotId() % 2) == 0 { pickupIncomingDelivery() }
            default { done } 
        `);
        expect(ir.rules).toHaveLength(1);
        const rule = ir.rules[0]!;
        expect(rule.description).toBe("stock");
    });

    test("inlines let bindings and drops the LetDecl", async () => {
        const ir = await compile(`
            rule "r" when true {
                let c: Number = currentCharge()
                if (c < 0.3) { charge() }
            }
            default { done }
        `);
        const body = ir.rules[0]!.body;
        // the let produces no statement; only the if survives.
        expect(body).toHaveLength(1);
        const branch = body[0] as Extract<IrStmt, { kind: "if" }>;
        expect(branch.kind).toBe("if");
        // the let-ref `c` was substituted with the inlined call expression tree.
        expect(branch.cond).toEqual({
            kind: "bin",
            op: "<",
            left: { kind: "call", fn: "currentCharge", args: [] },
            right: { kind: "num", value: 0.3 },
        });
    });

    test("flattens if/elseif/else into nested else branches", async () => {
        const ir = await compile(`
            rule "r" when true {
                if (currentCharge() < 0.2) { charge() }
                elseif (currentCharge() < 0.5) { yield }
                else { done }
            }
            default { done }
        `);
        const top = ir.rules[0]!.body[0] as Extract<IrStmt, { kind: "if" }>;
        expect(top.kind).toBe("if");
        expect(top.stmts).toEqual([{ kind: "call", fn: "charge", args: [] }]);
        // the elseif becomes a single nested `if` in the else branch...
        const nested = top.else?.[0] as Extract<IrStmt, { kind: "if" }>;
        expect(nested.kind).toBe("if");
        expect(nested.stmts).toEqual([{ kind: "yield" }]);
        // ...whose own else branch is the terminal else block.
        expect(nested.else).toEqual([{ kind: "done" }]);
    });

    test("routes match arms into separate bodies and names the param", async () => {
        const ir = await compile(`
            rule "r" when true {
                match nearestFreeCharger() {
                    none => { yield }
                    value(c: Target) => { goTo(c) }
                }
            }
            default { done }
        `);
        const match = ir.rules[0]!.body[0] as Extract<
            IrStmt,
            { kind: "match" }
        >;
        expect(match.kind).toBe("match");
        expect(match.expr).toEqual({
            kind: "call",
            fn: "nearestFreeCharger",
            args: [],
        });
        expect(match.none).toEqual([{ kind: "yield" }]);
        expect(match.value?.param).toBe("c");
        // the param ref inside the value arm lowers to a named runtime lookup.
        expect(match.value?.body).toEqual([
            { kind: "call", fn: "goTo", args: [{ kind: "param", name: "c" }] },
        ]);
    });

    test("emits a fully JSON-serializable artifact (no cross-refs)", async () => {
        const ir = await compile(`
            rule "r" when currentCharge() < 0.3 {
                match nearestFreeCharger() {
                    none => { yield }
                    value(c: Target) => { goTo(c) charge() }
                }
            }
            default { charge() }
        `);
        // round-trips through JSON unchanged => nothing but plain data inside.
        expect(JSON.parse(JSON.stringify(ir))).toEqual(ir);
    });
});
