import { describe, expect, it } from "vitest";
import type {
    Message,
    MessageCreateParams,
} from "@anthropic-ai/sdk/resources/messages";
import type { MessagesClient, WorkflowResult } from "../src/agent/index.js";
import { DEFAULT_POLICY_WPL } from "../src/default-policy.js";
import type { HarnessEvent, WorkflowPhaseName } from "../src/protocol.js";
import { HarnessSession } from "../src/session.js";
import { scriptedStream } from "./scripted-stream.js";

/**
 * Hermetic dispatch tests for the `requestImprovement` verb (48a.1, ADR-0025).
 * Only the model HTTP call is faked (a scripted client injected via the session
 * constructor's clientFactory — no live key); the sim, compiler, and language
 * services all run for real. Asserts the verb dispatches {@link runWorkflow},
 * returns the {@link WorkflowResult} as the RPC result, and emits `workflow`
 * phase events on the subscribe stream.
 */

/** A scripted Messages client: returns queued responses in order (no network). */
class ScriptedClient implements MessagesClient {
    private readonly queue: Message[];

    constructor(responses: Message[]) {
        this.queue = [...responses];
    }

    private nextResponse(): Message {
        const next = this.queue.shift();
        if (next === undefined) {
            throw new Error("ScriptedClient: no queued response");
        }
        return next;
    }

    messages = {
        create: (_params: MessageCreateParams): Promise<Message> =>
            Promise.resolve(this.nextResponse()),
        stream: (_params: MessageCreateParams) =>
            scriptedStream(this.nextResponse()),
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

/**
 * Build a session with a scripted plan-step client (via the injected factory)
 * and a live, running sim so the workflow has "before" telemetry to observe.
 */
async function runningSession(responses: Message[]): Promise<HarnessSession> {
    const session = new HarnessSession({
        clientFactory: () => new ScriptedClient(responses),
    });
    await session.init();
    session.startRun();
    for (let t = 0; t < 20; t += 1) {
        session.tickOnce();
    }
    return session;
}

describe("requestImprovement dispatch (the RPC seam wiring)", () => {
    it("dispatches runWorkflow and returns the WorkflowResult as the RPC result", async () => {
        // step 3 model: write a clean policy, then finish with findings text.
        const session = await runningSession([
            toolUseMessage("1", "writePolicy", { source: CLEAN_POLICY }),
            textMessage("2", "Held work and prioritized put-away."),
        ]);

        const response = await session.dispatch({
            id: "req-1",
            method: "requestImprovement",
            params: {
                request: "Improve delivery.",
                policySource: DEFAULT_POLICY_WPL,
            },
        });

        expect(response.id).toBe("req-1");
        expect(response.error).toBeUndefined();
        const result = response.result as WorkflowResult;
        expect(result.request).toBe("Improve delivery.");
        expect(result.applied).toBe(true);
        // the sim was running at step 1, so there is a "before" observation, and
        // the pass restarts + observes an "after" over the horizon.
        expect(result.before).not.toBeNull();
        expect(result.after).not.toBeNull();
        expect(result.reportText.length).toBeGreaterThan(0);
        expect(result.plan.toolCalls).toContain("writePolicy");
    });

    it("emits workflow phase events on the subscribe stream, ending at reported", async () => {
        const session = await runningSession([
            toolUseMessage("1", "writePolicy", { source: CLEAN_POLICY }),
            textMessage("2", "Done."),
        ]);

        const phases: WorkflowPhaseName[] = [];
        session.addEventListener((event: HarnessEvent) => {
            if (event.kind === "workflow") {
                phases.push(event.phase);
            }
        });

        await session.dispatch({
            id: "req-2",
            method: "requestImprovement",
            params: { request: "tune it", policySource: DEFAULT_POLICY_WPL },
        });

        // the fixed six-step phase sequence for an applied pass (ADR-0025);
        // `editing` fires on the first writePolicy, `reported` is terminal.
        expect(phases).toEqual([
            "observing",
            "planning",
            "editing",
            "applying",
            "running",
            "reported",
        ]);
    });
});
