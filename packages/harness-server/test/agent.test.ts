import { describe, expect, it } from "vitest";
import { DEFAULT_POLICY_WPL } from "../src/default-policy.js";
import { HarnessSession } from "../src/session.js";
import {
    AGENT_TOOLS,
    createAgentContext,
    DOC_TOPICS,
    executeTool,
    lookupDocumentation,
    PLAN_STEP_SYNTAX,
    runAgent,
    SYSTEM_PRIMER,
    type MessagesClient,
} from "../src/agent/index.js";
import type {
    Message,
    MessageCreateParams,
} from "@anthropic-ai/sdk/resources/messages";
import { scriptedStream } from "./scripted-stream.js";

/**
 * A scripted Anthropic Messages client: it returns queued responses in order,
 * capturing the params of each call. This keeps the round-trip hermetic — only
 * the model's HTTP call is faked; every tool executes against the real systems.
 * `runAgent` uses `create`; `stream` is provided so the double satisfies the
 * full {@link MessagesClient} surface.
 */
class ScriptedClient implements MessagesClient {
    readonly calls: MessageCreateParams[] = [];
    private readonly queue: Message[];

    constructor(responses: Message[]) {
        this.queue = [...responses];
    }

    private nextResponse(params: MessageCreateParams): Message {
        this.calls.push(params);
        const next = this.queue.shift();
        if (next === undefined) {
            throw new Error("ScriptedClient: no queued response");
        }
        return next;
    }

    messages = {
        create: (params: MessageCreateParams): Promise<Message> =>
            Promise.resolve(this.nextResponse(params)),
        stream: (params: MessageCreateParams) =>
            scriptedStream(this.nextResponse(params)),
    };
}

/** Build an assistant message that requests a single tool call. */
function toolUseMessage(
    id: string,
    name: string,
    input: Record<string, unknown>,
): Message {
    return {
        id: `msg_${id}`,
        type: "message",
        role: "assistant",
        model: "test-model",
        stop_reason: "tool_use",
        stop_sequence: null,
        usage: {} as Message["usage"],
        content: [{ type: "tool_use", id: `toolu_${id}`, name, input }],
    } as Message;
}

/** Build a terminal assistant message with final text. */
function textMessage(id: string, text: string): Message {
    return {
        id: `msg_${id}`,
        type: "message",
        role: "assistant",
        model: "test-model",
        stop_reason: "end_turn",
        stop_sequence: null,
        usage: {} as Message["usage"],
        content: [{ type: "text", text, citations: null }],
    } as Message;
}

describe("agent tool surface", () => {
    it("exposes exactly the seven ADR-0012 tools", () => {
        const names = AGENT_TOOLS.map((t) => t.name).sort();
        expect(names).toEqual(
            [
                "applyAndRestart",
                "getDiagnostics",
                "getDocumentation",
                "getTelemetrySummary",
                "queryTelemetry",
                "readPolicy",
                "writePolicy",
            ].sort(),
        );
    });

    it("readPolicy returns the client-supplied draft; writePolicy updates it", async () => {
        const session = new HarnessSession();
        const ctx = createAgentContext(session, 'rule "a" when true { yield }');
        const read = await executeTool(ctx, "readPolicy", {});
        expect(read.ok && (read.data as { source: string }).source).toBe(
            'rule "a" when true { yield }',
        );

        await executeTool(ctx, "writePolicy", { source: "NEW SOURCE" });
        const readAgain = await executeTool(ctx, "readPolicy", {});
        expect(
            readAgain.ok && (readAgain.data as { source: string }).source,
        ).toBe("NEW SOURCE");
    });

    it("getDiagnostics returns real language-service errors for a bad policy", async () => {
        const session = new HarnessSession();
        const ctx = createAgentContext(
            session,
            'rule "broken" when { charge() }',
        );
        const result = await executeTool(ctx, "getDiagnostics", {});
        expect(result.ok).toBe(true);
        if (result.ok) {
            const { diagnostics } = result.data as {
                diagnostics: unknown[];
            };
            expect(diagnostics.length).toBeGreaterThan(0);
        }
    });

    it("getTelemetrySummary reflects the running sim's recorded history", async () => {
        const session = new HarnessSession();
        await session.init();
        session.startRun();
        for (let t = 0; t < 20; t += 1) {
            session.tickOnce();
        }
        const ctx = createAgentContext(session, DEFAULT_POLICY_WPL);
        const result = await executeTool(ctx, "getTelemetrySummary", {});
        expect(result.ok).toBe(true);
        if (result.ok) {
            const summary = result.data as {
                batteryHealth: { avgBatteryPct: number };
            };
            expect(summary.batteryHealth.avgBatteryPct).toBeGreaterThan(0);
        }
    });

    it("returns an error result for an unknown tool", async () => {
        const session = new HarnessSession();
        const ctx = createAgentContext(session, DEFAULT_POLICY_WPL);
        const result = await executeTool(ctx, "nope", {});
        expect(result.ok).toBe(false);
    });
});

describe("getDocumentation corpus (progressive disclosure)", () => {
    it("with no topic returns the index of available topics", () => {
        const result = lookupDocumentation();
        expect(result.kind).toBe("index");
        if (result.kind === "index") {
            const names = result.topics.map((t) => t.topic).sort();
            expect(names).toEqual([...DOC_TOPICS].sort());
            for (const entry of result.topics) {
                expect(entry.summary.length).toBeGreaterThan(0);
            }
        }
    });

    it("an unknown topic falls back to the index (not an error)", () => {
        const result = lookupDocumentation("nonsense");
        expect(result.kind).toBe("index");
    });

    it("the api topic serves the authoritative builtins library verbatim", () => {
        const result = lookupDocumentation("api");
        expect(result.kind).toBe("topic");
        if (result.kind === "topic") {
            // the real @Library source: declares fn signatures the LS links against.
            expect(result.content).toContain("@Library");
            expect(result.content).toContain("fn charge(): Void");
            expect(result.content).toContain(
                "fn getStockedOrder(): Maybe<Order>",
            );
        }
    });

    it("the language topic teaches structure but withholds prescriptions", () => {
        const result = lookupDocumentation("LANGUAGE");
        expect(result.kind).toBe("topic");
        if (result.kind === "topic") {
            // structure is taught...
            expect(result.content).toMatch(/first rule\s+whose guard is true/i);
            expect(result.content).toMatch(/match/);
            // ...but no symptom->fix prescription leaks in.
            expect(result.content).not.toMatch(
                /to fix|you should (raise|lower)/i,
            );
        }
    });

    it("the metrics doc field names match the telemetry summary shape", () => {
        const result = lookupDocumentation("metrics");
        expect(result.kind).toBe("topic");
        if (result.kind === "topic") {
            expect(result.content).toContain("avgLatencyTicks");
            expect(result.content).toContain("avgBatteryPct");
            expect(result.content).toContain("inboundBacklog");
        }
    });

    it("executeTool getDocumentation routes topic and index through the corpus", async () => {
        const session = new HarnessSession();
        const ctx = createAgentContext(session, DEFAULT_POLICY_WPL);

        const index = await executeTool(ctx, "getDocumentation", {});
        expect(index.ok).toBe(true);
        if (index.ok) {
            expect((index.data as { kind: string }).kind).toBe("index");
        }

        const topic = await executeTool(ctx, "getDocumentation", {
            topic: "domain",
        });
        expect(topic.ok).toBe(true);
        if (topic.ok) {
            const data = topic.data as { kind: string; content: string };
            expect(data.kind).toBe("topic");
            expect(data.content).toMatch(/put-away|fulfillment|survival/i);
        }
    });
});

describe("agent loop (single manual round-trip)", () => {
    it("primer tells the AI the workload is a fixed constant replay", () => {
        expect(SYSTEM_PRIMER).toMatch(/constant replay/);
        expect(SYSTEM_PRIMER).toMatch(/cannot change the seed/);
    });

    it("baseline primer is layered: domain, vocabulary, tools, pull-uncertain, withhold-prescriptions", () => {
        // domain + vocabulary
        expect(SYSTEM_PRIMER).toMatch(/survival/);
        expect(SYSTEM_PRIMER).toMatch(/fulfillment/);
        expect(SYSTEM_PRIMER).toMatch(/put-away/);
        // tool overview names getDocumentation as the pull point
        expect(SYSTEM_PRIMER).toMatch(/getDocumentation/);
        // pull-uncertain instruction naming topics
        expect(SYSTEM_PRIMER).toMatch(/UNCERTAIN/i);
        expect(SYSTEM_PRIMER).toMatch(/"api"/);
        // withholds prescriptions: diagnosis is the AI's job, no symptom->fix table
        expect(SYSTEM_PRIMER).toMatch(/symptom→fix|no prescribed/i);
    });

    it("baseline primer stays lean: DSL syntax is NOT baked in (pushed at the edit step)", () => {
        // the concrete syntax skeleton lives in PLAN_STEP_SYNTAX, not the baseline.
        expect(SYSTEM_PRIMER).not.toContain('rule "description" when');
        expect(SYSTEM_PRIMER).not.toMatch(/none => \{/);
    });

    it("PLAN_STEP_SYNTAX pushes the WPL syntax skeleton for the edit step, no prescriptions", () => {
        expect(PLAN_STEP_SYNTAX).toContain('rule "description" when');
        expect(PLAN_STEP_SYNTAX).toMatch(/first rule\s+whose guard is true/i);
        expect(PLAN_STEP_SYNTAX).toMatch(/match/);
        expect(PLAN_STEP_SYNTAX).toMatch(/getDocumentation\("api"\)/);
        // structure only — no symptom->fix prescription
        expect(PLAN_STEP_SYNTAX).not.toMatch(
            /to fix|you should (raise|lower)/i,
        );
    });

    it("drives observe -> read -> write -> apply+restart end-to-end", async () => {
        const session = new HarnessSession();
        await session.init();
        session.startRun();
        for (let t = 0; t < 20; t += 1) {
            session.tickOnce();
        }
        const ctx = createAgentContext(session, DEFAULT_POLICY_WPL);

        // an inert-but-valid policy the AI "writes" mid-loop, then applies.
        const newPolicy =
            'rule "hold" when true { yield }\ndefault { pickupIncomingDelivery() }';

        // scripted model turns: each tool_use, then terminal findings text.
        const client = new ScriptedClient([
            toolUseMessage("1", "getTelemetrySummary", {}),
            toolUseMessage("2", "readPolicy", {}),
            toolUseMessage("3", "writePolicy", { source: newPolicy }),
            toolUseMessage("4", "getDiagnostics", {}),
            toolUseMessage("5", "applyAndRestart", {}),
            textMessage("6", "Applied the updated policy and restarted."),
        ]);

        const result = await runAgent(client, ctx, "Improve order delivery.", {
            model: "test-model",
        });

        // the full round-trip ran in order and terminated with findings.
        expect(result.toolCalls).toEqual([
            "getTelemetrySummary",
            "readPolicy",
            "writePolicy",
            "getDiagnostics",
            "applyAndRestart",
        ]);
        expect(result.stoppedReason).toBe("end_turn");
        expect(result.finalText).toMatch(/restarted/);

        // side effects landed on the real systems: draft updated + policy applied.
        expect(ctx.draft.source).toBe(newPolicy);
        // applyAndRestart minted a fresh run on the same pinned seed.
        expect(session.getState().runId).toBe("run-2");
        expect(session.getState().status).toBe("running");

        // every model turn carried the primer and the seven tools.
        expect(client.calls[0]?.system).toContain("constant replay");
        expect(client.calls[0]?.tools).toHaveLength(7);
    });

    it("stops at the iteration cap if the model never finishes", async () => {
        const session = new HarnessSession();
        const ctx = createAgentContext(session, DEFAULT_POLICY_WPL);
        // a client that always asks to read the policy again, never terminating.
        const looping: MessagesClient = {
            messages: {
                create: () =>
                    Promise.resolve(toolUseMessage("x", "readPolicy", {})),
                stream: () =>
                    scriptedStream(toolUseMessage("x", "readPolicy", {})),
            },
        };
        const result = await runAgent(looping, ctx, "loop forever", {
            model: "test-model",
            maxIterations: 3,
        });
        expect(result.stoppedReason).toBe("max_iterations");
        expect(result.toolCalls).toHaveLength(3);
    });
});
