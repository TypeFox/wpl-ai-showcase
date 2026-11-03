/**
 * The fixed six-step workflow (ADR-0012, 8b) — the control inversion that makes
 * the demo reliability model-INDEPENDENT. The APP owns the procedure; the model
 * owns the reasoning in step 3 and may apply its own result (ADR-0013).
 *
 *   1. observe  — read the running sim's telemetry (skipped if not running)
 *   2. read     — read the current working-draft policy
 *   3. plan     — THE model call: a bounded self-correction sub-loop that
 *                 proposes a policy, checks it against real language-service
 *                 diagnostics, fixes it (up to a few tries), and may call
 *                 applyAndRestart once satisfied — see {@link runPlanStep}.
 *                 This is the only free/reasoning step.
 *   4. apply    — compile + install the draft, gated by the compiler; skipped
 *                 when the model already applied the final draft
 *   5. wait     — await the apply (steps 4 and 5 are one awaited call here)
 *   6. restart  — restart the live sim at tick 0 on the SAME seed (unless the
 *                 model already did), and observe a fixed horizon on a headless
 *                 shadow run so the visible sim is never fast-forwarded
 *
 * The pass runs ONCE per request and terminates with a before/after findings
 * report. There is NO auto-retry on the metric outcome — the human closes the
 * loop between passes (ADR-0012). Server-internal (ADR-0017).
 */

import { APIUserAbortError } from "@anthropic-ai/sdk";
import type {
    Message,
    MessageParam,
    Tool,
    ToolResultBlockParam,
} from "@anthropic-ai/sdk/resources/messages";
import type { PolicyDiagnostic } from "../apply.js";
import type { TelemetrySummary } from "../telemetry.js";
import type { MessagesClient } from "./agent-loop.js";
import {
    CancelledError,
    PLAN_STEP_SYNTAX,
    SYSTEM_PRIMER,
} from "./agent-loop.js";
import { AGENT_TOOLS, type AgentContext, executeTool } from "./tools.js";

/** How many ticks to advance the restarted sim before observing the "after". */
const DEFAULT_HORIZON_TICKS = 200;
/** Default bound on step-3 fix attempts (an erroring write consumes one). */
const DEFAULT_MAX_PLAN_TRIES = 3;
/** Default max output tokens per model turn in the plan sub-loop. */
const DEFAULT_MAX_TOKENS = 8124;
/**
 * Backstop on plan-loop model turns. The try-bound counts erroring writes; this
 * caps total iterations so a model that only pulls docs (never writes) still
 * terminates.
 */
const PLAN_LOOP_ITERATION_CAP = 8;

/**
 * The named phases of the six-step workflow, pushed to the UI to drive the
 * auto-switch (ADR-0016, ADR-0025). `editing` → the client shows the editor;
 * `observing`/`running` → the client shows the sim. `reported` is terminal.
 */
export type WorkflowPhase =
    | "observing"
    | "planning"
    | "editing"
    | "applying"
    | "running"
    | "reported";

/** Sink for workflow phase transitions (ADR-0025). Server wires it to the wire. */
type PhaseListener = (phase: WorkflowPhase) => void;

/** Severity of a {@link WorkflowLog}. Mirrors the protocol's `LogLevel`. */
type WorkflowLogLevel = "info" | "warn" | "error" | "phase";

/** One observability line emitted as the workflow runs. */
export interface WorkflowLog {
    readonly level: WorkflowLogLevel;
    /** The one-line human-readable message. */
    readonly message: string;
    /** Optional extra detail (already stringified for display). */
    readonly detail?: string;
}

/**
 * Sink for observability lines emitted throughout the pass. Kept as a plain
 * callback so `agent/` imports nothing from the protocol or DOM (ADR-0017); the
 * session wires it to both stdout and the `log` event stream.
 */
type LogListener = (log: WorkflowLog) => void;

/**
 * Sink for streamed assistant-text deltas from the plan-step model turn. Called
 * with each incremental chunk as the LLM streams so the session can push it over
 * the subscribe stream (`agentDelta`) for a token-by-token UI. Kept as a plain
 * callback so agent/ imports nothing from the protocol or DOM (ADR-0017).
 */
type DeltaListener = (text: string) => void;

/** Configuration for one six-step workflow pass. */
export interface WorkflowConfig {
    /** The Claude model id for the plan step (ADR-0012: latest Opus-tier). */
    readonly model: string;
    /** Ticks to advance the restarted sim before observing the "after". */
    readonly horizonTicks?: number;
    /** Bound on step-3 fix attempts (an erroring write consumes one try). */
    readonly maxPlanTries?: number;
    /** Max output tokens per model turn. */
    readonly maxTokens?: number;
    /**
     * Optional phase sink (ADR-0025). Called as the workflow crosses each phase
     * so the session can push it over the subscribe stream for the UI's
     * auto-switch. Kept as a plain callback so agent/ imports nothing from the
     * protocol or DOM (ADR-0017).
     */
    readonly onPhase?: PhaseListener;
    /**
     * Optional observability sink. Called with a human-readable line at every
     * meaningful milestone (LLM request/response timing, tool calls, diagnostics,
     * apply outcome) so a stalling pass is visible in the feed and on stdout.
     * Purely informational — it never affects control flow.
     */
    readonly onLog?: LogListener;
    /**
     * Optional streamed-delta sink. Called with each incremental chunk of the
     * plan-step model's assistant text so the UI can render the reasoning live.
     * Purely informational — it never affects control flow.
     */
    readonly onDelta?: DeltaListener;
    /**
     * Optional abort signal. When fired, the in-flight plan-step model turn is
     * aborted mid-stream and the pass stops where it stands — no policy is applied
     * and the draft is left as-is. The session wires this to a per-pass
     * AbortController driven by the `cancelImprovement` verb.
     */
    readonly signal?: AbortSignal;
}

/** The outcome of the step-3 plan / self-correction sub-loop. */
interface PlanStepResult {
    /** The model's final assistant text (its plan rationale). */
    readonly finalText: string;
    /** The tool names the model called in the sub-loop, in order. */
    readonly toolCalls: readonly string[];
    /** How many erroring-write fix attempts were consumed. */
    readonly tries: number;
    /** Whether the final draft compiles clean (no diagnostics). */
    readonly diagnosticsCleared: boolean;
    /** The diagnostics remaining on the draft when the sub-loop ended. */
    readonly remainingDiagnostics: readonly PolicyDiagnostic[];
}

/** The result of a full six-step workflow pass. */
export interface WorkflowResult {
    /** The user request that kicked off the pass. */
    readonly request: string;
    /**
     * Whether the pass was cancelled mid-flight (the in-flight model turn was
     * aborted via {@link WorkflowConfig.signal}). A cancelled pass applies no
     * policy, runs no restart, and carries no `editedSource`; the draft is left
     * exactly as the AI had it when the cancel landed.
     */
    readonly cancelled?: boolean;
    /** The "before" observation, or null if the sim was not running at step 1. */
    readonly before: TelemetrySummary | null;
    /** The "after" observation, taken over the fixed horizon post-restart. */
    readonly after: TelemetrySummary | null;
    /** How many ticks the "after" window covers. */
    readonly horizonTicks: number;
    /** The step-3 plan / self-correction outcome. */
    readonly plan: PlanStepResult;
    /** Whether the draft compiled and was applied (step 4). */
    readonly applied: boolean;
    /** If the apply was blocked, the diagnostics that blocked it. */
    readonly applyDiagnostics?: readonly PolicyDiagnostic[];
    /** The before/after findings narrative (strictly factual — ADR-0014). */
    readonly reportText: string;
    /**
     * The policy source this pass left running, present only when `applied` is
     * true (a model-applied draft counts even if a later step was blocked).
     * The client adopts it into the editor so the visible draft matches what is
     * now running server-side (blocked applies leave the editor untouched —
     * ADR-0015).
     */
    readonly editedSource?: string;
}

/**
 * Crafts a system message
 */
function sys(msg: string): string {
    return `SYSTEM: ${msg}`;
}

/**
 * Run one fixed six-step pass for a request. The app drives steps 1, 2, 4, 5, 6
 * as direct in-process calls; step 3 is the single model call. Terminates with a
 * before/after findings report; never auto-retries on the metric outcome.
 *
 * @param client the Messages client (real Anthropic client or a test double)
 * @param ctx the live session / compiler / draft the workflow acts on
 * @param request the user request that kicks off the pass
 * @param config the model id and loop bounds
 * @returns the before/after observations, the plan outcome, and the report
 */
export async function runWorkflow(
    client: MessagesClient,
    ctx: AgentContext,
    request: string,
    config: WorkflowConfig,
): Promise<WorkflowResult> {
    const horizonTicks = config.horizonTicks ?? DEFAULT_HORIZON_TICKS;
    const log = (
        level: WorkflowLogLevel,
        message: string,
        detail?: string,
    ): void =>
        config.onLog?.({ level, message, ...(detail ? { detail } : {}) });
    // emit a phase and log the transition on one line so the feed and stdout
    // both mark each step boundary.
    const emit = (phase: WorkflowPhase): void => {
        config.onPhase?.(phase);
        log("phase", phase);
    };

    log("info", `user: "${request}"`);

    // step 1 — observe (only meaningful if the sim is actually running).
    emit("observing");
    const running = ctx.session.isRunning();
    const before = running ? ctx.session.getTelemetry().summary() : null;
    log(
        "info",
        running
            ? "observed 'before' telemetry"
            : "sim not running — no 'before' telemetry",
    );

    // step 2 — read the current working draft (the tool reads ctx.draft).
    const readResult = await executeTool(ctx, "readPolicy", {});
    const policyBefore =
        readResult.ok && isSource(readResult.data)
            ? readResult.data.source
            : ctx.draft.source;

    // step 3 — plan: the single model call, with self-correction (deliverable D).
    // emits `editing` the first time the model writes the policy (ADR-0025).
    emit("planning");
    let plan: PlanStepResult;
    try {
        plan = await runPlanStep(client, ctx, request, before, policyBefore, {
            model: config.model,
            maxPlanTries: config.maxPlanTries ?? DEFAULT_MAX_PLAN_TRIES,
            maxTokens: config.maxTokens ?? DEFAULT_MAX_TOKENS,
            onPhase: config.onPhase,
            onLog: config.onLog,
            onDelta: config.onDelta,
            signal: config.signal,
        });
    } catch (cause) {
        // a cancel during the plan step aborts the pass here: stop where we
        // stand, apply nothing, restart nothing, and leave the draft as-is. The
        // session surfaces the cancellation confirmation on the event stream.
        if (cause instanceof CancelledError) {
            // a policy the model applied before the cancel is still running.
            const appliedSource = ctx.draft.appliedSource;
            log(
                "warn",
                appliedSource === undefined
                    ? "pass cancelled — no policy applied"
                    : "pass cancelled — the model's applied policy stays running",
            );
            emit("reported");
            return {
                request,
                cancelled: true,
                before,
                after: null,
                horizonTicks,
                plan: cancelledPlanResult(),
                ...appliedOutcome(appliedSource),
                reportText: "The improvement pass was cancelled.",
            };
        }
        throw cause;
    }
    log(
        "info",
        `plan done: ${plan.toolCalls.length} tool call(s), ${plan.tries} fix attempt(s), diagnostics ${plan.diagnosticsCleared ? "clear" : "NOT clear"}`,
    );

    // step 4 + 5 — apply (compiler-gated) and wait for it to land. Skipped when
    // the model already applied and restarted on exactly the final draft.
    const modelApplied = ctx.draft.appliedSource === ctx.draft.source;
    if (modelApplied) {
        log("info", "model applied the final draft — skipping app apply");
        return finishPass(ctx, request, before, horizonTicks, plan, log, emit);
    }
    emit("applying");
    const apply = await ctx.session.applyPolicy({ dsl: ctx.draft.source });
    if (!apply.ok) {
        // a blocked apply is terminal for this pass (ADR-0025 `reported`).
        log(
            "error",
            `apply BLOCKED by compiler: ${apply.diagnostics.length} diagnostic(s)`,
            apply.diagnostics.map((d) => d.message).join("\n"),
        );
        emit("reported");
        // the compile gate rejected the draft: the previous policy keeps running
        // (ADR-0015). Report before + why the apply was blocked; no restart.
        return {
            request,
            before,
            after: null,
            horizonTicks,
            plan,
            ...appliedOutcome(ctx.draft.appliedSource),
            applyDiagnostics: apply.diagnostics,
            reportText: buildBlockedReport(
                plan,
                apply.diagnostics,
                ctx.draft.appliedSource !== undefined,
            ),
        };
    }

    log("info", "apply ok — policy installed");

    // step 6 — restart the live sim at tick 0 on the same seed.
    emit("running");
    ctx.session.restartRun();
    return finishPass(ctx, request, before, horizonTicks, plan, log, emit);
}

/**
 * Observe the "after" for an applied pass and build its report. The live sim
 * has already restarted at tick 0; the horizon is observed on a headless shadow
 * run of the same seed and strategy, so the visible run is never fast-forwarded.
 */
function finishPass(
    ctx: AgentContext,
    request: string,
    before: TelemetrySummary | null,
    horizonTicks: number,
    plan: PlanStepResult,
    log: (level: WorkflowLogLevel, message: string, detail?: string) => void,
    emit: (phase: WorkflowPhase) => void,
): WorkflowResult {
    const after = ctx.session.previewRun(horizonTicks);
    log(
        "info",
        `observed 'after' telemetry over ${horizonTicks} ticks (headless run, same seed)`,
    );
    emit("reported");
    return {
        request,
        before,
        after,
        horizonTicks,
        plan,
        applied: true,
        reportText: buildReport(before, after, horizonTicks, plan),
        editedSource: ctx.draft.source,
    };
}

/**
 * The applied/editedSource fields for a pass that ended without a clean app
 * apply: if the model applied a policy earlier in the pass, that policy is what
 * is running, so the client must adopt it.
 */
function appliedOutcome(
    appliedSource: string | undefined,
): Pick<WorkflowResult, "applied" | "editedSource"> {
    return appliedSource === undefined
        ? { applied: false }
        : { applied: true, editedSource: appliedSource };
}

/** Bounds for the step-3 sub-loop, resolved from {@link WorkflowConfig}. */
interface PlanStepBounds {
    readonly model: string;
    readonly maxPlanTries: number;
    readonly maxTokens: number;
    /** Phase sink; the sub-loop emits `editing` on the first writePolicy. */
    readonly onPhase?: PhaseListener;
    /** Observability sink; the sub-loop logs each LLM turn and tool call. */
    readonly onLog?: LogListener;
    /** Streamed-delta sink; the sub-loop forwards each model text chunk. */
    readonly onDelta?: DeltaListener;
    /** Abort signal; aborts the in-flight model turn and ends the sub-loop. */
    readonly signal?: AbortSignal;
}

/** A placeholder plan result for a cancelled pass (no tool calls, no tries). */
function cancelledPlanResult(): PlanStepResult {
    return {
        finalText: "",
        toolCalls: [],
        tries: 0,
        diagnosticsCleared: false,
        remainingDiagnostics: [],
    };
}

/**
 * Step 3 — the plan / self-correction sub-loop (deliverable D, the "AI grapples
 * with the language" beat). Offers writePolicy / getDiagnostics /
 * getDocumentation / applyAndRestart; the app owns observe/read and the report,
 * and applies the draft itself if the model did not (ADR-0013). After every
 * writePolicy the app AUTO-RUNS getDiagnostics and folds the result into the
 * tool_result, so the model always sees real language-service diagnostics
 * without having to ask. An erroring write consumes one try; the loop ends when
 * the model stops calling tools or the try-bound is exhausted (step 4's compile
 * gate is the backstop for a still-dirty draft).
 *
 * The pushed WPL syntax ({@link PLAN_STEP_SYNTAX}) is injected here via the
 * system suffix — the "known-needs pushed into the edit step" half of the split.
 */
async function runPlanStep(
    client: MessagesClient,
    ctx: AgentContext,
    request: string,
    before: TelemetrySummary | null,
    policyBefore: string,
    bounds: PlanStepBounds,
): Promise<PlanStepResult> {
    // step 3 offers the edit/diagnose/pull/apply tools — not observe.
    const planTools = AGENT_TOOLS.filter((tool) =>
        PLAN_STEP_TOOL_NAMES.has(tool.name),
    ) as Tool[];

    // base system prompt
    const system = `## PRIMER
${SYSTEM_PRIMER}

${PLAN_STEP_SYNTAX}
`;
    const observed =
        before === null
            ? "The simulation is not currently running, so there is no telemetry to observe yet."
            : `Current telemetry:\n${JSON.stringify(before, null, 2)}`;
    const extendedSysPrompt = `${system}

## OBSERVED STATUS
${observed}

## CURRENT WPL POLICY
\`\`\`wpl
${policyBefore}
\`\`\`

## NOTES ON CHANGES

If the user requests a change, reason about it, then call \`writePolicy\` with the full revised policy.
After each \`writePolicy\` you will receive real diagnostics.
If there are errors, fix them and write again.
When the policy is clean and you are satisfied, call \`applyAndRestart\` to run it, then stop and briefly explain your change.
    `;
    const task = `### User Request\n\n${request}`;

    const log = (
        level: WorkflowLogLevel,
        message: string,
        detail?: string,
    ): void =>
        bounds.onLog?.({ level, message, ...(detail ? { detail } : {}) });

    const messages: MessageParam[] = [{ role: "user", content: task }];
    const toolCalls: string[] = [];
    let tries = 0;
    let lastDiagnostics: readonly PolicyDiagnostic[] = [];
    let emittedEditing = false;

    for (
        let iteration = 0;
        iteration < PLAN_LOOP_ITERATION_CAP;
        iteration += 1
    ) {
        // turn-boundary cancel check: if a cancel landed between turns, stop here
        // before spending another model call. Mid-turn cancels are caught by the
        // stream's AbortSignal below (which rejects finalMessage()).
        if (bounds.signal?.aborted === true) {
            throw new CancelledError();
        }
        log(
            "info",
            sys(
                `request: ${iteration + 1}/${PLAN_LOOP_ITERATION_CAP} model=${bounds.model} maxTokens=${bounds.maxTokens}, awaiting response...`,
            ),
        );
        const startedAt = Date.now();
        // stream the turn so text deltas reach the UI live; finalMessage() still
        // yields the assembled Message so tool_use handling is unchanged. An abort
        // rejects finalMessage() with an AbortError → translated to CancelledError.
        let response: Message;
        try {
            const stream = client.messages.stream(
                {
                    model: bounds.model,
                    max_tokens: bounds.maxTokens,
                    system: extendedSysPrompt,
                    tools: planTools,
                    messages,
                    stop_sequences: [
                        "<promise>DONE_CHANGED</promise>",
                        "<promise>DONE_ANSWERED</promise>",
                    ],
                },
                bounds.signal ? { signal: bounds.signal } : undefined,
            );
            if (bounds.onDelta !== undefined) {
                const onDelta = bounds.onDelta;
                stream.on("text", (textDelta) => onDelta(textDelta));
            }
            response = await stream.finalMessage();
        } catch (cause) {
            // an aborted stream rejects with an AbortError-named error; the
            // top-of-loop signal check is the turn-boundary backstop.
            if (isAbortError(cause)) {
                throw new CancelledError();
            }
            throw cause;
        }
        const elapsedMs = Date.now() - startedAt;
        const responseToolNames = response.content
            .filter((block) => block.type === "tool_use")
            .map((block) => block.name);
        log(
            "info",
            sys(
                `response: ${(elapsedMs / 1000).toFixed(1)}s stop=${response.stop_reason ?? "?"} in=${response.usage?.input_tokens ?? "?"}tok out=${response.usage?.output_tokens ?? "?"}tok tools=[${responseToolNames.join(", ")}]`,
            ),
        );
        messages.push({ role: "assistant", content: response.content });

        const toolUses = response.content.filter(
            (block) => block.type === "tool_use",
        );
        if (response.stop_reason !== "tool_use" || toolUses.length === 0) {
            // the model is satisfied: refresh diagnostics for an accurate report.
            lastDiagnostics = await currentDiagnostics(ctx);
            log(
                "info",
                sys(
                    `plan loop ended — model satisfied (draft diagnostics ${lastDiagnostics.length === 0 ? "clear" : `= ${lastDiagnostics.length}`})`,
                ),
            );
            return {
                finalText: collectText(response),
                toolCalls,
                tries,
                diagnosticsCleared: lastDiagnostics.length === 0,
                remainingDiagnostics: lastDiagnostics,
            };
        }

        const toolResults: ToolResultBlockParam[] = [];
        for (const toolUse of toolUses) {
            toolCalls.push(toolUse.name);
            const input = (toolUse.input as Record<string, unknown>) ?? {};
            if (toolUse.name === "applyAndRestart") {
                bounds.onPhase?.("applying");
                log("phase", "applying");
            }
            const result = await executeTool(ctx, toolUse.name, input);
            if (
                toolUse.name === "applyAndRestart" &&
                result.ok &&
                isApplied(result.data)
            ) {
                bounds.onPhase?.("running");
                log("phase", "running");
            }

            if (toolUse.name === "writePolicy") {
                // first write → the AI is editing: flip the UI to the editor.
                if (!emittedEditing) {
                    bounds.onPhase?.("editing");
                    log("phase", "editing");
                    emittedEditing = true;
                }
                // app auto-runs diagnostics after every write and folds them in.
                lastDiagnostics = await currentDiagnostics(ctx);
                if (lastDiagnostics.length > 0) {
                    tries += 1;
                    log(
                        "warn",
                        `writePolicy → ${lastDiagnostics.length} diagnostic(s) (fix attempt ${tries}/${bounds.maxPlanTries})`,
                        lastDiagnostics.map((d) => d.message).join("\n"),
                    );
                } else {
                    log("info", "writePolicy → clean (no diagnostics)");
                }
                toolResults.push({
                    type: "tool_result",
                    tool_use_id: toolUse.id,
                    content: JSON.stringify({
                        written: result.ok,
                        diagnostics: lastDiagnostics,
                    }),
                });
                continue;
            }

            log(
                result.ok ? "info" : "warn",
                `tool call '${toolUse.name}' → ${result.ok ? "ok" : "error"}`,
                result.ok ? undefined : result.error,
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

        // try-bound: stop re-fixing once the erroring-write budget is spent.
        if (tries >= bounds.maxPlanTries && lastDiagnostics.length > 0) {
            log(
                "warn",
                sys(
                    `plan loop stopped — fix budget exhausted (${tries}/${bounds.maxPlanTries}) with ${lastDiagnostics.length} diagnostic(s) remaining`,
                ),
            );
            return {
                finalText: "",
                toolCalls,
                tries,
                diagnosticsCleared: false,
                remainingDiagnostics: lastDiagnostics,
            };
        }
    }

    lastDiagnostics = await currentDiagnostics(ctx);
    log(
        "warn",
        sys(
            `plan loop hit iteration cap (${PLAN_LOOP_ITERATION_CAP} turns) — draft diagnostics ${lastDiagnostics.length === 0 ? "clear" : `= ${lastDiagnostics.length}`}`,
        ),
    );
    return {
        finalText: "",
        toolCalls,
        tries,
        diagnosticsCleared: lastDiagnostics.length === 0,
        remainingDiagnostics: lastDiagnostics,
    };
}

/** The tools offered in step 3 — edit, diagnose, pull docs, and apply. */
const PLAN_STEP_TOOL_NAMES: ReadonlySet<string> = new Set([
    "writePolicy",
    "getDiagnostics",
    "getDocumentation",
    "applyAndRestart",
]);

/** Run the real language-service diagnostics for the current draft. */
async function currentDiagnostics(
    ctx: AgentContext,
): Promise<readonly PolicyDiagnostic[]> {
    const result = await ctx.compiler.apply(ctx.draft.source);
    return result.ok ? [] : result.diagnostics;
}

/** Concatenate the text blocks of an assistant message into a single string. */
function collectText(message: Message): string {
    return message.content
        .filter((block) => block.type === "text")
        .map((block) => block.text)
        .join("");
}

/**
 * True when an error is an abort. Two shapes reach here: the SDK's own
 * {@link APIUserAbortError} (checked by `instanceof` — it does NOT set
 * `error.name`, so its `name` is the inherited `"Error"` and a name match would
 * miss it), and the platform's native abort, a DOMException/Error named
 * `AbortError` (checked by name so we don't import a DOM type on the server). A
 * raw AbortSignal check in the caller is the belt-and-braces backstop.
 */
function isAbortError(cause: unknown): boolean {
    if (cause instanceof APIUserAbortError) {
        return true;
    }
    if (cause instanceof Error) {
        return (
            cause.name === "AbortError" || cause.name === "APIUserAbortError"
        );
    }
    return false;
}

/** True when an applyAndRestart payload reports a successful apply. */
function isApplied(data: unknown): boolean {
    return (
        typeof data === "object" &&
        data !== null &&
        (data as { applied?: unknown }).applied === true
    );
}

/** Narrow a tool-result payload to the readPolicy shape. */
function isSource(data: unknown): data is { source: string } {
    return (
        typeof data === "object" &&
        data !== null &&
        typeof (data as { source?: unknown }).source === "string"
    );
}

/**
 * Build the before/after findings report — strictly factual (ADR-0014). Reports
 * the plan rationale and the metric deltas; it does not editorialize on whether
 * the change was "good" beyond stating the numbers.
 */
function buildReport(
    before: TelemetrySummary | null,
    after: TelemetrySummary,
    horizonTicks: number,
    plan: PlanStepResult,
): string {
    const lines: string[] = [];
    lines.push("");
    if (plan.finalText.length > 0) {
        lines.push(`AI: ${plan.finalText}`);
        lines.push("");
    }
    lines.push(
        sys(
            `Applied the revised policy and restarted on the same seed; observed ${horizonTicks} ticks.`,
        ),
    );
    if (before === null) {
        lines.push(
            sys(
                "No 'before' telemetry was available (the sim was not running at the start of this pass).",
            ),
        );
        lines.push("");
        lines.push(`After:\n${JSON.stringify(after, null, 2)}`);
        return lines.join("\n");
    }
    lines.push("");
    lines.push(sys("Before/after (factual):"));
    lines.push(
        formatDelta(
            "Fulfillment rate %",
            before.ordersService.fulfillmentRatePct,
            after.ordersService.fulfillmentRatePct,
        ),
    );
    lines.push(
        formatDelta(
            "Avg latency (ticks)",
            before.ordersService.avgLatencyTicks,
            after.ordersService.avgLatencyTicks,
        ),
    );
    lines.push(
        formatDelta(
            "Fulfilled/min",
            before.ordersService.fulfilledPerMin,
            after.ordersService.fulfilledPerMin,
        ),
    );
    lines.push(
        formatDelta(
            "Avg battery %",
            before.batteryHealth.avgBatteryPct,
            after.batteryHealth.avgBatteryPct,
        ),
    );
    lines.push(
        formatDelta(
            "Dead robots",
            before.batteryHealth.deadCount,
            after.batteryHealth.deadCount,
        ),
    );
    return lines.join("\n");
}

/** Report for a pass whose apply was blocked by the compiler (no restart). */
function buildBlockedReport(
    plan: PlanStepResult,
    diagnostics: readonly PolicyDiagnostic[],
    modelApplied: boolean,
): string {
    const lines: string[] = [];
    lines.push("");
    if (plan.finalText.length > 0) {
        lines.push(`Plan: ${plan.finalText}`);
        lines.push("");
    }
    lines.push(
        sys(
            `The revised policy did not compile, so it was not applied and ${modelApplied ? "the policy the AI applied earlier in this pass" : "the previous policy"} is still running. ${diagnostics.length} diagnostic(s):`,
        ),
    );
    for (const diag of diagnostics) {
        lines.push(`- ${diag.message}`);
    }
    return lines.join("\n");
}

/** Format one metric's before → after delta line. */
function formatDelta(label: string, before: number, after: number): string {
    const delta = after - before;
    const sign = delta > 0 ? "+" : "";
    return `- ${label}: ${round(before)} → ${round(after)} (${sign}${round(delta)})`;
}

/** Round to two decimals for readable report numbers. */
function round(n: number): number {
    return Math.round(n * 100) / 100;
}
