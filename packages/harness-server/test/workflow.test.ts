import { describe, expect, it } from "vitest";
import { DEFAULT_POLICY_WPL } from "../src/default-policy.js";
import { HarnessSession } from "../src/session.js";
import {
    createAgentContext,
    PLAN_STEP_SYNTAX,
    runWorkflow,
    type MessagesClient,
    type WorkflowPhase,
} from "../src/agent/index.js";
import type {
    Message,
    MessageCreateParams,
} from "@anthropic-ai/sdk/resources/messages";
import {
    abortingStream,
    apiAbortingStream,
    scriptedStream,
} from "./scripted-stream.js";

/**
 * A scripted Messages client for the six-step workflow: returns queued responses
 * in order and captures each call's params. Only the model HTTP call is faked —
 * every tool executes against the real sim / language services. The plan step
 * uses `stream`; `create` is kept for the non-streaming loop.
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

/** A small clean policy the model "writes" to replace the running one. */
const CLEAN_POLICY =
    'rule "hold" when true { yield }\ndefault { pickupIncomingDelivery() }';
/** A policy that fails real language-service diagnostics (missing guard expr). */
const BROKEN_POLICY = 'rule "broken" when { charge() }';

async function runningSession(): Promise<HarnessSession> {
    const session = new HarnessSession();
    await session.init();
    session.startRun();
    for (let t = 0; t < 20; t += 1) {
        session.tickOnce();
    }
    return session;
}

describe("six-step workflow (the demo control structure)", () => {
    it("drives observe -> read -> plan -> apply -> restart -> observe in one pass", async () => {
        const session = await runningSession();
        const ctx = createAgentContext(session, DEFAULT_POLICY_WPL);

        // step 3 model: write a clean policy, then finish with findings text.
        const client = new ScriptedClient([
            toolUseMessage("1", "writePolicy", { source: CLEAN_POLICY }),
            textMessage("2", "Held work and prioritized put-away."),
        ]);

        const result = await runWorkflow(client, ctx, "Improve delivery.", {
            model: "test-model",
            horizonTicks: 30,
        });

        // before was observed by the APP (sim was running), after over the horizon.
        expect(result.before).not.toBeNull();
        expect(result.after).not.toBeNull();
        expect(result.horizonTicks).toBe(30);
        // the clean policy the model wrote is what got applied + restarted.
        expect(result.applied).toBe(true);
        expect(ctx.draft.source).toBe(CLEAN_POLICY);
        expect(session.getState().runId).toBe("run-2");
        expect(session.getState().status).toBe("running");
        // one pass terminates with a before/after report; no auto-retry.
        expect(result.reportText).toMatch(/Before\/after/);
    });

    it("step 3 offers the edit/diagnose/pull/apply tools, with pushed syntax", async () => {
        const session = await runningSession();
        const ctx = createAgentContext(session, DEFAULT_POLICY_WPL);
        const client = new ScriptedClient([
            toolUseMessage("1", "writePolicy", { source: CLEAN_POLICY }),
            textMessage("2", "done."),
        ]);

        await runWorkflow(client, ctx, "tune it", { model: "test-model" });

        const planCall = client.calls[0];
        const toolNames = (planCall?.tools ?? []).map((t) => t.name).sort();
        expect(toolNames).toEqual([
            "applyAndRestart",
            "getDiagnostics",
            "getDocumentation",
            "writePolicy",
        ]);
        // observe stays with the app (ADR-0013).
        expect(toolNames).not.toContain("getTelemetrySummary");
        // PLAN_STEP_SYNTAX is injected into the plan-step system prompt.
        expect(planCall?.system).toContain(PLAN_STEP_SYNTAX);
    });

    it("restarts the live sim at tick 0 and observes the horizon headlessly", async () => {
        const session = await runningSession();
        const ctx = createAgentContext(session, DEFAULT_POLICY_WPL);
        const client = new ScriptedClient([
            toolUseMessage("1", "writePolicy", { source: CLEAN_POLICY }),
            textMessage("2", "done."),
        ]);

        const result = await runWorkflow(client, ctx, "improve", {
            model: "test-model",
            horizonTicks: 30,
        });

        // the visible run was not fast-forwarded through the horizon.
        expect(session.getState().runId).toBe("run-2");
        expect(session.getState().tick).toBe(0);
        // the headless "after" matches the live run once it reaches the horizon.
        for (let t = 0; t < 30; t += 1) {
            session.tickOnce();
        }
        expect(result.after).toEqual(session.getTelemetry().summary());
    });

    it("skips the app apply when the model applied the final draft itself", async () => {
        const session = await runningSession();
        const ctx = createAgentContext(session, DEFAULT_POLICY_WPL);
        const phases: WorkflowPhase[] = [];
        const client = new ScriptedClient([
            toolUseMessage("1", "writePolicy", { source: CLEAN_POLICY }),
            toolUseMessage("2", "applyAndRestart", {}),
            textMessage("3", "Applied the hold rule."),
        ]);

        const result = await runWorkflow(client, ctx, "improve", {
            model: "test-model",
            horizonTicks: 10,
            onPhase: (phase) => phases.push(phase),
        });

        expect(result.plan.toolCalls).toEqual([
            "writePolicy",
            "applyAndRestart",
        ]);
        expect(result.applied).toBe(true);
        expect(result.editedSource).toBe(CLEAN_POLICY);
        expect(result.after).not.toBeNull();
        // exactly one restart: the model's. The app did not restart again.
        expect(session.getState().runId).toBe("run-2");
        expect(phases).toEqual([
            "observing",
            "planning",
            "editing",
            "applying",
            "running",
            "reported",
        ]);
    });

    it("applies again when the model edits the draft after applying", async () => {
        const session = await runningSession();
        const ctx = createAgentContext(session, DEFAULT_POLICY_WPL);
        const revised = `${CLEAN_POLICY}\n`;
        const client = new ScriptedClient([
            toolUseMessage("1", "writePolicy", { source: CLEAN_POLICY }),
            toolUseMessage("2", "applyAndRestart", {}),
            toolUseMessage("3", "writePolicy", { source: revised }),
            textMessage("4", "Tweaked it."),
        ]);

        const result = await runWorkflow(client, ctx, "improve", {
            model: "test-model",
            horizonTicks: 10,
        });

        // the final draft differs from what the model applied, so the app applies it.
        expect(result.applied).toBe(true);
        expect(result.editedSource).toBe(revised);
        expect(session.getState().runId).toBe("run-3");
    });

    it("reports the model-applied policy when a later draft is blocked", async () => {
        const session = await runningSession();
        const ctx = createAgentContext(session, DEFAULT_POLICY_WPL);
        const client = new ScriptedClient([
            toolUseMessage("1", "writePolicy", { source: CLEAN_POLICY }),
            toolUseMessage("2", "applyAndRestart", {}),
            toolUseMessage("3", "writePolicy", { source: BROKEN_POLICY }),
            textMessage("4", "Oops."),
        ]);

        const result = await runWorkflow(client, ctx, "improve", {
            model: "test-model",
        });

        // the broken draft was blocked, but the model's earlier apply is running.
        expect(result.applyDiagnostics?.length).toBeGreaterThan(0);
        expect(result.applied).toBe(true);
        expect(result.editedSource).toBe(CLEAN_POLICY);
        expect(session.getState().runId).toBe("run-2");
        expect(result.reportText).toMatch(/applied earlier in this pass/);
    });

    it("self-corrects: broken write -> real diagnostics -> clean write (D)", async () => {
        const session = await runningSession();
        const ctx = createAgentContext(session, DEFAULT_POLICY_WPL);

        // model writes broken first, then (after seeing diagnostics) writes clean.
        const client = new ScriptedClient([
            toolUseMessage("1", "writePolicy", { source: BROKEN_POLICY }),
            toolUseMessage("2", "writePolicy", { source: CLEAN_POLICY }),
            textMessage("3", "Fixed the guard and applied."),
        ]);

        const result = await runWorkflow(client, ctx, "improve", {
            model: "test-model",
            horizonTicks: 10,
        });

        // one erroring write consumed one try; the final draft is clean + applied.
        expect(result.plan.tries).toBe(1);
        expect(result.plan.diagnosticsCleared).toBe(true);
        expect(result.applied).toBe(true);
        expect(ctx.draft.source).toBe(CLEAN_POLICY);

        // the app auto-ran diagnostics after the broken write (model never asked).
        expect(result.plan.toolCalls).toEqual(["writePolicy", "writePolicy"]);
        // the broken-write tool_result carried diagnostics back to the model:
        // the second model call must have received a tool_result mentioning them.
        const secondCall = client.calls[1];
        const payload = JSON.stringify(secondCall?.messages ?? []);
        expect(payload).toMatch(/tool_result/);
        expect(payload).toMatch(/diagnostics/);
        // and the diagnostics were real (the broken guard produced a parser
        // message); the tool_result content is a JSON string, so quotes escape.
        expect(payload).toMatch(/message/);
        expect(payload).toMatch(/Expecting/);
    });

    it("blocks the apply when the draft never compiles clean (try-bound spent)", async () => {
        const session = await runningSession();
        const ctx = createAgentContext(session, DEFAULT_POLICY_WPL);

        // model keeps writing broken policies; bound at 2 tries.
        const client = new ScriptedClient([
            toolUseMessage("1", "writePolicy", { source: BROKEN_POLICY }),
            toolUseMessage("2", "writePolicy", { source: BROKEN_POLICY }),
            toolUseMessage("3", "writePolicy", { source: BROKEN_POLICY }),
        ]);

        const result = await runWorkflow(client, ctx, "improve", {
            model: "test-model",
            maxPlanTries: 2,
        });

        // the sub-loop stopped at the bound; step 4's compile gate rejected apply.
        expect(result.plan.diagnosticsCleared).toBe(false);
        expect(result.applied).toBe(false);
        expect(result.applyDiagnostics?.length).toBeGreaterThan(0);
        expect(result.after).toBeNull();
        // previous policy is still running — no restart happened.
        expect(session.getState().runId).toBe("run-1");
        expect(result.reportText).toMatch(/did not compile/);
    });

    it("emits phase events in order to drive the UI auto-switch (ADR-0025)", async () => {
        const session = await runningSession();
        const ctx = createAgentContext(session, DEFAULT_POLICY_WPL);
        const client = new ScriptedClient([
            toolUseMessage("1", "writePolicy", { source: CLEAN_POLICY }),
            textMessage("2", "done."),
        ]);

        const phases: WorkflowPhase[] = [];
        await runWorkflow(client, ctx, "improve", {
            model: "test-model",
            horizonTicks: 5,
            onPhase: (p) => phases.push(p),
        });

        // the full happy-path phase sequence: observe -> plan -> edit -> apply
        // -> run -> report. `editing` fires on the first writePolicy.
        expect(phases).toEqual([
            "observing",
            "planning",
            "editing",
            "applying",
            "running",
            "reported",
        ]);
    });

    it("a blocked apply still terminates with a `reported` phase (no `running`)", async () => {
        const session = await runningSession();
        const ctx = createAgentContext(session, DEFAULT_POLICY_WPL);
        const client = new ScriptedClient([
            toolUseMessage("1", "writePolicy", { source: BROKEN_POLICY }),
        ]);

        const phases: WorkflowPhase[] = [];
        await runWorkflow(client, ctx, "improve", {
            model: "test-model",
            maxPlanTries: 1,
            onPhase: (p) => phases.push(p),
        });

        expect(phases).toContain("applying");
        expect(phases.at(-1)).toBe("reported");
        // no restart happened, so the sim never re-entered the `running` phase.
        expect(phases).not.toContain("running");
    });

    it("observes no 'before' when the sim is not running at step 1", async () => {
        const session = new HarnessSession();
        await session.init();
        const ctx = createAgentContext(session, DEFAULT_POLICY_WPL);
        const client = new ScriptedClient([
            toolUseMessage("1", "writePolicy", { source: CLEAN_POLICY }),
            textMessage("2", "applied."),
        ]);

        const result = await runWorkflow(client, ctx, "start improving", {
            model: "test-model",
            horizonTicks: 5,
        });

        expect(result.before).toBeNull();
        expect(result.applied).toBe(true);
        expect(result.reportText).toMatch(/No 'before' telemetry/);
    });

    it("streams the plan-step assistant text to onDelta", async () => {
        const session = await runningSession();
        const ctx = createAgentContext(session, DEFAULT_POLICY_WPL);
        const client = new ScriptedClient([
            toolUseMessage("1", "writePolicy", { source: CLEAN_POLICY }),
            textMessage("2", "Prioritized put-away over idle."),
        ]);

        const deltas: string[] = [];
        await runWorkflow(client, ctx, "improve", {
            model: "test-model",
            horizonTicks: 5,
            onDelta: (text) => deltas.push(text),
        });

        // the final text turn streamed its text through onDelta.
        expect(deltas.join("")).toContain("Prioritized put-away over idle.");
    });

    it("cancels mid-plan: aborted stream → no apply, no restart, cancelled result", async () => {
        const session = await runningSession();
        const ctx = createAgentContext(session, DEFAULT_POLICY_WPL);
        const runIdBefore = session.getState().runId;

        // a client whose plan-step stream is aborted immediately.
        const client: MessagesClient = {
            messages: {
                create: () => {
                    throw new Error("unused in this test");
                },
                stream: () => abortingStream(),
            },
        };

        const phases: WorkflowPhase[] = [];
        const result = await runWorkflow(client, ctx, "improve", {
            model: "test-model",
            onPhase: (p) => phases.push(p),
        });

        expect(result.cancelled).toBe(true);
        expect(result.applied).toBe(false);
        expect(result.editedSource).toBeUndefined();
        // the pass stopped where it stood: no restart, so the run id is unchanged.
        expect(session.getState().runId).toBe(runIdBefore);
        // a cancelled pass still terminates with `reported` (never `running`).
        expect(phases.at(-1)).toBe("reported");
        expect(phases).not.toContain("running");
    });

    it("cancels mid-plan on the SDK's real APIUserAbortError (name is 'Error')", async () => {
        const session = await runningSession();
        const ctx = createAgentContext(session, DEFAULT_POLICY_WPL);
        const runIdBefore = session.getState().runId;

        // the SDK's genuine abort error: `instanceof APIUserAbortError` but with
        // the inherited name "Error", so a name-only check would let it escape
        // and leave the UI stuck on the last-emitted `planning` phase.
        const client: MessagesClient = {
            messages: {
                create: () => {
                    throw new Error("unused in this test");
                },
                stream: () => apiAbortingStream(),
            },
        };

        const phases: WorkflowPhase[] = [];
        const result = await runWorkflow(client, ctx, "improve", {
            model: "test-model",
            onPhase: (p) => phases.push(p),
        });

        expect(result.cancelled).toBe(true);
        expect(result.applied).toBe(false);
        expect(session.getState().runId).toBe(runIdBefore);
        // the fix: this shape now also terminates cleanly with `reported`.
        expect(phases.at(-1)).toBe("reported");
        expect(phases).not.toContain("running");
    });
});
