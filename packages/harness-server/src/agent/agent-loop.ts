/**
 * The purpose-built agent loop (ADR-0012) — a small, hand-rolled loop calling
 * the Claude Messages API directly (NOT ACP, NOT an off-the-shelf agent SDK).
 * The harness owns the loop, tool dispatch, and prompt assembly; the model owns
 * only the reasoning. Server-internal (ADR-0017): the tool surface never crosses
 * the WS wire.
 *
 * This slice (8a) proves the plumbing with a single round-trip: prompt the model,
 * it calls tools wired to the real sim/DSL/language services, and terminates with
 * text. The fixed six-step workflow, layered primer, and self-correction sub-loop
 * come in 8b.
 */

import type {
    Message,
    MessageCreateParams,
    MessageParam,
    Tool,
    ToolResultBlockParam,
} from "@anthropic-ai/sdk/resources/messages";
import { AGENT_TOOLS, type AgentContext, executeTool } from "./tools.js";

/**
 * Per-request options passed alongside a Messages call — currently just the
 * {@link AbortSignal} used to cancel an in-flight model turn. Structurally
 * matches the Anthropic SDK's `RequestOptions` slice the loop relies on.
 */
export interface MessagesRequestOptions {
    /** Aborts the in-flight request when fired (cancel mid-stream). */
    readonly signal?: AbortSignal;
}

/**
 * The minimal streaming handle the plan step consumes: text deltas arrive via
 * `on("text", ...)` and the assembled turn via `finalMessage()`. Typed
 * structurally so the SDK's `MessageStream` and a test double satisfy it
 * identically (the loop stays hermetically testable without a live API).
 */
export interface MessageStreamLike {
    /** Subscribe to incremental assistant-text deltas as they stream in. */
    on(event: "text", listener: (textDelta: string) => void): this;
    /** Resolve with the fully assembled final {@link Message} for the turn. */
    finalMessage(): Promise<Message>;
}

/**
 * The minimal slice of the Anthropic client the loop depends on. `create` is the
 * non-streaming single round-trip (used by the 8a plumbing loop); `stream` is the
 * streaming variant the plan step uses so it can forward token deltas to the UI
 * and abort the turn mid-flight (both accept a per-request {@link AbortSignal}).
 * Typed structurally so a real `Anthropic` client and a test double satisfy it
 * identically, keeping the loop hermetically testable without a live API.
 */
export interface MessagesClient {
    messages: {
        create(
            params: MessageCreateParams,
            options?: MessagesRequestOptions,
        ): Promise<Message>;
        stream(
            params: MessageCreateParams,
            options?: MessagesRequestOptions,
        ): MessageStreamLike;
    };
}

/**
 * Thrown when a pass is cancelled — either the streaming call was aborted
 * mid-turn or the plan loop observed the abort flag at a turn boundary. Carried
 * up so {@link runWorkflow} can translate it into a terminal, no-apply result
 * rather than a hard failure. Kept in `agent/` so the module stays import-free.
 */
export class CancelledError extends Error {
    constructor(message = "improvement pass cancelled") {
        super(message);
        this.name = "CancelledError";
    }
}

/** Configuration for a single agent run. The model is required — no default. */
export interface AgentLoopConfig {
    /** The Claude model id to use (ADR-0012: latest Opus-tier for reasoning). */
    readonly model: string;
    /** Max output tokens per model turn. */
    readonly maxTokens?: number;
    /** Backstop on loop iterations so a misbehaving model can't loop forever. */
    readonly maxIterations?: number;
    /** Optional extra system-prompt text appended after the baseline primer. */
    readonly systemSuffix?: string;
}

/** The outcome of an agent run. */
export interface AgentRunResult {
    /** The model's final assistant text (its findings). */
    readonly finalText: string;
    /** The tool names the model called, in order (for observation/tests). */
    readonly toolCalls: readonly string[];
    /** Why the loop ended: the model finished, or the iteration cap was hit. */
    readonly stoppedReason: "end_turn" | "max_iterations";
    /** The full transcript, for callers that want to inspect or continue it. */
    readonly messages: readonly MessageParam[];
}

const DEFAULT_MAX_TOKENS = 4096;
const DEFAULT_MAX_ITERATIONS = 12;

/**
 * The lean baseline system primer (IMPL-PART-2-RESOLVED.md §3), sent every turn.
 * Layered by design (ADR-0012, 8b):
 *
 * - It frames the DOMAIN and its VOCABULARY (robots, orders, items, chargers,
 *   storage, delivery pads; the survival / fulfillment / put-away flows).
 * - It gives the TOOL overview and names getDocumentation as the pull point.
 * - It states the running-system fact: a fixed constant replay (held seed) so
 *   before/after comparisons are controlled.
 * - It teaches that DIAGNOSIS is the AI's job and WITHHOLDS prescriptions — the
 *   symptom→fix leap stays live reasoning (ADR-0014).
 * - It tells the AI to PULL uncertain material via getDocumentation rather than
 *   guess, naming the exact topics.
 *
 * The concrete DSL SYNTAX is deliberately NOT here — it is pushed at the edit
 * step (see {@link PLAN_STEP_SYNTAX}), keeping this baseline lean. That is the
 * push-known / pull-uncertain split: known syntax pushed where it's used,
 * uncertain detail pulled on demand.
 */
export const SYSTEM_PRIMER = `You are tuning a per-robot control policy (written in WPL, a small domain-specific language) for a warehouse robotics simulation.

## The domain and its vocabulary
A fleet of robots shares a warehouse floor and each runs the SAME policy, independently, once per tick. Each robot commits at most one action per tick. The vocabulary you will work in:
- robot: carries at most one item; holds at most one claimed order; has a charge level from 0.0 (empty) to 1.0 (full).
- order: a request to fulfill; pending until a robot claims it (a claim reserves it).
- item: a physical unit a robot can pick up, carry, store, or deliver.
- charger / storage slot / delivery pad: where robots refill charge, stow inbound items, and drop off fulfilled orders.

Three flows compete for each robot's single action: survival (reach a charger before dying), fulfillment (claim order → fetch item → deliver), and put-away (pick up an incoming delivery → store it so shelves stay stocked). How a policy arbitrates between them is what you are tuning.

## Your tools
- getTelemetrySummary / queryTelemetry: read strictly factual telemetry about the running sim (symptoms only — counts, rates, averages; never a cause).
- readPolicy / writePolicy: read and edit the current WPL policy source (writePolicy updates a working draft; it does not apply it).
- getDiagnostics: compile the current draft through the real language services and get parser/type errors.
- applyAndRestart: apply the draft and restart the sim on the same fixed seed.
- getDocumentation: pull curated docs on demand. Topics: "language" (WPL structure), "api" (the full function/type catalog), "domain" (entities and flows), "metrics" (the telemetry groups). When you are UNCERTAIN about a function name, a signature, or a metric's meaning, PULL the relevant topic instead of guessing.

## The running system
The workload is a fixed, constant replay: the seed is held constant, so restarting reruns the identical workload. Before/after comparisons are therefore controlled — a metric change reflects YOUR policy change, not a different workload. You cannot change the seed.

## Your job
The telemetry reports symptoms only. Diagnosing the cause and deciding what to change is YOUR reasoning — there is no prescribed symptom→fix table. Observe, reason about the policy, make a change, and judge it against the before/after metrics.`;

/**
 * The concrete WPL syntax and semantics PUSHED into the edit step (step 3 of the
 * six-step workflow), NOT into the always-on baseline primer. This is the
 * "known-needs pushed" half of the push-known / pull-uncertain split: the AI is
 * about to WRITE a policy, so the syntax skeleton it needs is placed right where
 * it writes rather than pulled on demand.
 *
 * The orchestrator (8b step 3) injects this via {@link AgentLoopConfig.systemSuffix}
 * when it runs the plan/self-correction sub-loop. It teaches STRUCTURE only — the
 * shape of a valid policy — and withholds any prescription about WHAT to change.
 * The full function catalog stays behind getDocumentation("api").
 */
export const PLAN_STEP_SYNTAX = `## WPL syntax (you are about to edit the policy)
A policy is an ordered list of rules followed by exactly one \`default\`. It runs once per robot per tick.

    rule "description" when <guard> {
        <statements>
    }
    default {
        <statements>
    }

Rule ORDER is priority: rules are checked top to bottom and the FIRST rule whose guard is true owns the tick; later rules do not run. \`default\` runs only if no rule matched. A rule commits at most one action per path — multi-step jobs emerge across ticks because guards key off the robot's carried/claimed state.

Guards are boolean expressions. Operators by decreasing precedence: \`^\`, then \`* /\`, then \`+ -\`, then \`>= <= < >\`, then \`== !=\`, then \`and\` / \`or\`; unary \`!\` and \`-\`; parentheses group. Calls look like \`currentCharge()\`.

Control:
- \`yield\` — stop this rule and fall through to the next rule below (side effects already committed stand).
- \`done\` — end rule evaluation for this tick.

Many functions return \`Maybe<T>\` (a value or nothing). You cannot use the value directly; unwrap it with \`match\`, whose \`none\` and \`value\` legs are each optional:

    match nearestFreeStorageSlot() {
        none => { yield }
        value(slot: Target) => { storeTo(slot) }
    }

Locals: \`let name: Type = expr\`. Types: \`Number\`, \`Bool\`, \`Target\`, \`Item\`, \`Order\`, \`Void\`, or \`Maybe<T>\`. Comments: \`// line\` or \`/* block */\`.

For the exact function names and signatures, call getDocumentation("api").`;

/**
 * Run one agent pass: prompt the model with the given task, let it call tools
 * (executed in-process against the real systems in {@link AgentContext}), and
 * loop until the model finishes or the iteration cap is hit.
 *
 * The loop is manual and explicit (ADR-0012): each iteration sends the full
 * transcript, appends the assistant turn, executes every `tool_use` block, and
 * feeds all `tool_result` blocks back in a single user message.
 *
 * @param client the Messages client (real Anthropic client or a test double)
 * @param ctx the live session / compiler / draft the tools act on
 * @param task the user request that kicks off the pass
 * @param config the model id and loop limits
 * @returns the final text, the tool calls made, and the transcript
 */
export async function runAgent(
    client: MessagesClient,
    ctx: AgentContext,
    task: string,
    config: AgentLoopConfig,
): Promise<AgentRunResult> {
    const maxTokens = config.maxTokens ?? DEFAULT_MAX_TOKENS;
    const maxIterations = config.maxIterations ?? DEFAULT_MAX_ITERATIONS;
    const system =
        config.systemSuffix === undefined
            ? SYSTEM_PRIMER
            : `${SYSTEM_PRIMER}\n\n${config.systemSuffix}`;
    const tools = AGENT_TOOLS as Tool[];

    const messages: MessageParam[] = [{ role: "user", content: task }];
    const toolCalls: string[] = [];

    for (let iteration = 0; iteration < maxIterations; iteration += 1) {
        const response = await client.messages.create({
            model: config.model,
            max_tokens: maxTokens,
            system,
            tools,
            messages,
        });

        // preserve the assistant turn verbatim (tool_use blocks must be echoed
        // back so the tool_result blocks can reference their ids).
        messages.push({ role: "assistant", content: response.content });

        const toolUses = response.content.filter(
            (block) => block.type === "tool_use",
        );

        if (response.stop_reason !== "tool_use" || toolUses.length === 0) {
            return {
                finalText: collectText(response),
                toolCalls,
                stoppedReason: "end_turn",
                messages,
            };
        }

        // execute every requested tool and return all results in ONE user turn.
        const toolResults: ToolResultBlockParam[] = [];
        for (const toolUse of toolUses) {
            toolCalls.push(toolUse.name);
            const result = await executeTool(
                ctx,
                toolUse.name,
                (toolUse.input as Record<string, unknown>) ?? {},
            );
            toolResults.push({
                type: "tool_result",
                tool_use_id: toolUse.id,
                content: JSON.stringify(
                    result.ok ? result.data : { error: result.error },
                ),
                ...(result.ok ? {} : { is_error: true }),
            });
        }
        messages.push({ role: "user", content: toolResults });
    }

    return {
        finalText: "",
        toolCalls,
        stoppedReason: "max_iterations",
        messages,
    };
}

/** Concatenate the text blocks of an assistant message into a single string. */
function collectText(message: Message): string {
    return message.content
        .filter((block) => block.type === "text")
        .map((block) => block.text)
        .join("");
}
