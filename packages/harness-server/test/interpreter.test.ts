import { beforeAll, describe, expect, test } from "vitest";
import { EmptyFileSystem, type LangiumDocument } from "langium";
import { parseHelper } from "langium/test";
import type { IrPolicy, Policy } from "wpl-language";
import { compilePolicy, createWplServices } from "wpl-language";
import {
    Maybe,
    runPolicy,
    type RobotContext,
    type WplValue,
} from "../src/interpreter.js";

let parse: ReturnType<typeof parseHelper<Policy>>;

beforeAll(async () => {
    const services = createWplServices(EmptyFileSystem);
    await services.shared.workspace.WorkspaceManager.initializeWorkspace([]);
    parse = parseHelper<Policy>(services.Wpl);
});

/** Parse + compile a policy source into the executable artifact. */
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

/**
 * A fake RobotContext driven by a lookup of builtin behaviors. Records the
 * ordered sequence of calls so a test can assert exactly which builtins ran
 * (and thus which rule/arm/branch executed).
 */
class FakeContext implements RobotContext {
    readonly calls: string[] = [];
    constructor(
        private readonly behaviors: Record<
            string,
            (args: readonly WplValue[]) => WplValue | undefined
        >,
    ) {}

    call(fn: string, args: readonly WplValue[]): WplValue | undefined {
        this.calls.push(fn);
        const behavior = this.behaviors[fn];
        if (!behavior) {
            throw new Error(`unexpected builtin call: ${fn}`);
        }
        return behavior(args);
    }
}

describe("interpreter", () => {
    test("first true guard owns the tick; later rules do not run", async () => {
        const ir = await compile(`
            rule "a" when currentCharge() < 0.5 { charge() }
            rule "b" when true { goTo(location()) }
            default { done }
        `);
        const ctx = new FakeContext({
            currentCharge: () => 0.2,
            charge: () => undefined,
        });
        runPolicy(ir, ctx);
        // rule "a" matched and acted; rule "b" (and default) never evaluated.
        expect(ctx.calls).toEqual(["currentCharge", "charge"]);
    });

    test("a false guard falls through to the next rule", async () => {
        const ir = await compile(`
            rule "a" when currentCharge() < 0.5 { charge() }
            rule "b" when true { pickupIncomingDelivery() }
            default { done }
        `);
        const ctx = new FakeContext({
            currentCharge: () => 0.9,
            pickupIncomingDelivery: () => undefined,
        });
        runPolicy(ir, ctx);
        expect(ctx.calls).toEqual(["currentCharge", "pickupIncomingDelivery"]);
    });

    test("yield falls through to the next rule mid-body", async () => {
        const ir = await compile(`
            rule "a" when true { yield }
            rule "b" when true { charge() }
            default { done }
        `);
        const ctx = new FakeContext({ charge: () => undefined });
        runPolicy(ir, ctx);
        // "a" yielded before acting; "b" then ran.
        expect(ctx.calls).toEqual(["charge"]);
    });

    test("done halts all evaluation for the tick", async () => {
        const ir = await compile(`
            rule "a" when true { done }
            rule "b" when true { charge() }
            default { charge() }
        `);
        const ctx = new FakeContext({ charge: () => undefined });
        runPolicy(ir, ctx);
        // "a" did nothing but early-exit; nothing else ran, not even default.
        expect(ctx.calls).toEqual([]);
    });

    test("default floor runs when every rule yields", async () => {
        const ir = await compile(`
            rule "a" when true { yield }
            default { pickupIncomingDelivery() }
        `);
        const ctx = new FakeContext({
            pickupIncomingDelivery: () => undefined,
        });
        runPolicy(ir, ctx);
        expect(ctx.calls).toEqual(["pickupIncomingDelivery"]);
    });

    test("match none arm runs on an absent Maybe", async () => {
        const ir = await compile(`
            rule "r" when true {
                match nearestFreeCharger() {
                    none => { yield }
                    value(c: Target) => { goTo(c) }
                }
            }
            default { pickupIncomingDelivery() }
        `);
        const ctx = new FakeContext({
            nearestFreeCharger: () => Maybe.none(),
            pickupIncomingDelivery: () => undefined,
        });
        runPolicy(ir, ctx);
        // none arm yielded, so the default floor picked up.
        expect(ctx.calls).toEqual([
            "nearestFreeCharger",
            "pickupIncomingDelivery",
        ]);
    });

    test("match value arm binds the unwrapped value to the param", async () => {
        const ir = await compile(`
            rule "r" when true {
                match nearestFreeCharger() {
                    none => { yield }
                    value(c: Target) => { goTo(c) }
                }
            }
            default { done }
        `);
        const charger = { __handle: "charger:1" } as const;
        const goToArgs: WplValue[] = [];
        const ctx = new FakeContext({
            nearestFreeCharger: () => Maybe.some(charger),
            goTo: (args) => {
                goToArgs.push(...args);
                return undefined;
            },
        });
        runPolicy(ir, ctx);
        expect(ctx.calls).toEqual(["nearestFreeCharger", "goTo"]);
        // the param `c` resolved to the exact unwrapped handle.
        expect(goToArgs).toEqual([charger]);
    });

    test("if/elseif/else selects the correct branch", async () => {
        const ir = await compile(`
            rule "r" when true {
                if (currentCharge() < 0.2) { charge() }
                elseif (currentCharge() < 0.5) { pickupIncomingDelivery() }
                else { goTo(location()) }
            }
            default { done }
        `);
        const ctx = new FakeContext({
            currentCharge: () => 0.4,
            pickupIncomingDelivery: () => undefined,
        });
        runPolicy(ir, ctx);
        // 0.4: first branch false, elseif true -> pickup; else never taken.
        expect(ctx.calls).toEqual([
            "currentCharge",
            "currentCharge",
            "pickupIncomingDelivery",
        ]);
    });

    test("boolean operators short-circuit", async () => {
        const ir = await compile(`
            rule "r" when false and currentCharge() < 1.0 { charge() }
            default { pickupIncomingDelivery() }
        `);
        const ctx = new FakeContext({
            // currentCharge must NOT be called: `false and _` short-circuits.
            currentCharge: () => {
                throw new Error("right operand should not be evaluated");
            },
            pickupIncomingDelivery: () => undefined,
        });
        runPolicy(ir, ctx);
        expect(ctx.calls).toEqual(["pickupIncomingDelivery"]);
    });

    test("arithmetic and comparison evaluate as expected", async () => {
        const ir = await compile(`
            rule "r" when currentCharge() * 2.0 >= 1.0 { charge() }
            default { done }
        `);
        const ctx = new FakeContext({
            currentCharge: () => 0.5,
            charge: () => undefined,
        });
        runPolicy(ir, ctx);
        // 0.5 * 2 = 1.0 >= 1.0 -> guard true -> charge.
        expect(ctx.calls).toEqual(["currentCharge", "charge"]);
    });

    test("park runs as the floor when the put-away guard is false", async () => {
        // mirrors the shipped default policy's tail: put-away is guarded, park
        // is the idle floor.
        const ir = await compile(`
            rule "put away inbound" when hasIncomingDelivery() {
                pickupIncomingDelivery()
            }
            default { park() }
        `);
        const ctx = new FakeContext({
            hasIncomingDelivery: () => false,
            park: () => undefined,
        });
        runPolicy(ir, ctx);
        // nothing to put away -> fall through to the park floor.
        expect(ctx.calls).toEqual(["hasIncomingDelivery", "park"]);
    });

    test("put-away rule owns the tick when its guard is true; park never runs", async () => {
        const ir = await compile(`
            rule "put away inbound" when hasIncomingDelivery() {
                pickupIncomingDelivery()
            }
            default { park() }
        `);
        const ctx = new FakeContext({
            hasIncomingDelivery: () => true,
            pickupIncomingDelivery: () => undefined,
            park: () => {
                throw new Error("park floor should not run");
            },
        });
        runPolicy(ir, ctx);
        expect(ctx.calls).toEqual([
            "hasIncomingDelivery",
            "pickupIncomingDelivery",
        ]);
    });
});

describe("runPolicy decision (debug overlay)", () => {
    test("reports the matched rule's index and description", async () => {
        const ir = await compile(`
            rule "charge" when currentCharge() < 0.5 { charge() }
            rule "work" when true { pickupIncomingDelivery() }
            default { park() }
        `);
        const ctx = new FakeContext({
            currentCharge: () => 0.9,
            pickupIncomingDelivery: () => undefined,
        });
        const decision = runPolicy(ir, ctx);
        // the first rule's guard is false; the second ("work", index 1) owns it.
        expect(decision).toEqual({
            kind: "rule",
            index: 1,
            description: "work",
        });
    });

    test("reports the default floor when every rule yields", async () => {
        const ir = await compile(`
            rule "a" when true { yield }
            default { park() }
        `);
        const ctx = new FakeContext({ park: () => undefined });
        expect(runPolicy(ir, ctx)).toEqual({ kind: "default" });
    });

    test("attributes a done inside a rule body to that rule", async () => {
        const ir = await compile(`
            rule "stop here" when true { done }
            default { park() }
        `);
        const ctx = new FakeContext({});
        expect(runPolicy(ir, ctx)).toEqual({
            kind: "rule",
            index: 0,
            description: "stop here",
        });
    });

    test("reports none when a done fires from the floor (no rule entered)", async () => {
        const ir = await compile(`
            rule "a" when false { charge() }
            default { done }
        `);
        const ctx = new FakeContext({});
        expect(runPolicy(ir, ctx)).toEqual({ kind: "none" });
    });
});
