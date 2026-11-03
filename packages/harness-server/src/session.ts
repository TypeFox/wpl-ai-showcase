import Anthropic from "@anthropic-ai/sdk";
import type { IrPolicy } from "wpl-language";
import {
    createAgentContext,
    type MessagesClient,
    runWorkflow,
    type WorkflowResult,
} from "./agent/index.js";
import { compileDefaultPolicy, PolicyCompiler } from "./apply.js";
import {
    RPC_METHOD_NOT_FOUND,
    type ApplyPolicyParams,
    type ApplyPolicyResult,
    type HarnessEvent,
    type HarnessState,
    type RequestImprovementParams,
    type RpcRequest,
    type RpcResponse,
    type ScenarioConfig,
    type SpeedConfig,
} from "./protocol.js";
import { GridSim } from "./sim.js";
import { TelemetryStore, type TelemetrySummary } from "./telemetry.js";
import type { WorkflowLog } from "./agent/workflow.js";

/** Default wall-clock tick interval (ms); the 1x speed. */
export const DEFAULT_TICK_INTERVAL_MS = 250;

/** Floor on the tick interval (ms) — the fastest speed the presenter can select. */
export const MIN_TICK_INTERVAL_MS = 10;

/**
 * The default pinned seed a session starts on and returns to on {@link
 * HarnessSession.resetRun}. Stated explicitly (rather than leaking the sim's own
 * default) so the pinned-seed contract (ADR-0011) is visible at the call site.
 */
export const DEFAULT_SEED = 1;

/**
 * The Claude model driving the plan step of the six-step workflow (ADR-0012 specifies opus, but we're deviating).
 * Set HERE at the call site — the workflow itself bakes in no
 * default (WorkflowConfig.model is required), per the 8a handoff (item 5).
 */
const PLAN_MODEL = "claude-sonnet-5-5";

/**
 * Builds the {@link MessagesClient} the workflow's plan step calls. Injected via
 * the {@link HarnessSession} constructor so tests pass a scripted double and
 * never touch a live key; the default builds a real `@anthropic-ai/sdk` client
 * (which reads `ANTHROPIC_API_KEY` from the environment). Kept server-internal
 * (ADR-0017): the client never crosses the WS wire.
 */
export type MessagesClientFactory = () => MessagesClient;

/** Options for constructing a {@link HarnessSession}. */
export interface HarnessSessionOptions {
    /**
     * Factory for the workflow's Messages client. Defaults to a real Anthropic
     * client built lazily on first `requestImprovement` (so hermetic tests that
     * never call it need no key and no SDK network setup).
     */
    readonly clientFactory?: MessagesClientFactory;
}

/** A listener invoked when the session emits an event on the subscribe stream. */
export type EventListener = (event: HarnessEvent) => void;

/**
 * A listener invoked whenever {@link HarnessSession.restartRun} mints a fresh
 * running sim. The server uses it to (re)arm its tick loop, so a restart from
 * any caller (the `restartRun` verb, `resetRun`, or the AI workflow) visibly runs.
 */
export type RestartListener = () => void;

/**
 * The production {@link MessagesClientFactory}: a real `@anthropic-ai/sdk`
 * client. The SDK reads `ANTHROPIC_API_KEY` from the environment, so the key
 * lives in the process env, never in code or on the wire (ADR-0017). Structural
 * typing lets the concrete `Anthropic` satisfy the loop's {@link MessagesClient}.
 */
const defaultClientFactory: MessagesClientFactory = () =>
    new Anthropic({
        apiKey: process.env.ANTHROPIC_API_KEY,
    }) as unknown as MessagesClient;

/**
 * The pure, transport-free core of the harness. It owns the discrete
 * {@link GridSim} plus the run state and turns a parsed {@link RpcRequest} into
 * an {@link RpcResponse} via {@link dispatch}. Advancing the sim is
 * {@link tickOnce}, which the server drives from a timer — keeping the timer out
 * of this core (CODING_STANDARDS) so the tick/emit behavior is directly
 * unit-testable without a live socket or wall clock.
 */
export class HarnessSession {
    private status: HarnessState["status"] = "idle";
    private runId: string | undefined;
    private runCounter = 0;
    /**
     * The pinned seed driving the workload (ADR-0011). Every restart from idle
     * replays the identical stream from this seed; only {@link reseed} changes
     * it. Starting a value that differs from the sim's default surfaces the
     * pinned-seed contract explicitly rather than leaking the sim's own default.
     */
    private seed = DEFAULT_SEED;
    /** The presenter-tunable scenario dials, applied on the next start from idle. */
    private scenario: ScenarioConfig = {};
    /**
     * The presenter-selected tick interval (ms) — a LIVE control. Changing it
     * takes effect immediately: the snapshot reflects the new value at once and
     * the server re-times its running loop to match, so the sim visibly speeds
     * up or slows down mid-run without a restart. The renderer interpolates to
     * this value each frame so motion stays in sync with the new cadence.
     */
    private tickIntervalMs = DEFAULT_TICK_INTERVAL_MS;
    /**
     * The last-good compiled strategy (ADR-0024). Installed into every sim this
     * session builds so behavior survives sim rebuilds (start/restart/reset/
     * scenario/reseed). Undefined until {@link init} compiles the shipped default;
     * a failed {@link applyPolicy} leaves this untouched (last-good stays live).
     */
    private strategy: IrPolicy | undefined;
    /** Compiles WPL text to a strategy artifact; reused across every apply. */
    private readonly compiler = new PolicyCompiler();
    /**
     * The per-tick telemetry store (IMPL-PART-2-RESOLVED.md §2). Fed from
     * {@link tickOnce} and reset by {@link buildSim} so each run's history is
     * scoped to that run. Server-internal (ADR-0017): the AI's
     * getTelemetrySummary/queryTelemetry tools read it in-process; it never
     * crosses the WS wire.
     */
    private readonly telemetry = new TelemetryStore();
    private sim = this.buildSim();
    private readonly listeners = new Set<EventListener>();
    private readonly restartListeners = new Set<RestartListener>();
    /**
     * Factory for the workflow's Messages client (ADR-0012). Injected so tests
     * pass a scripted double; the default builds a real Anthropic client on first
     * use. Server-internal (ADR-0017) — never exposed over the wire.
     */
    private readonly clientFactory: MessagesClientFactory;
    /** Lazily-built plan-step client, cached across requests once constructed. */
    private client: MessagesClient | undefined;
    /**
     * The abort controller for the in-flight {@link requestImprovement} pass, or
     * undefined when none is running. {@link cancelImprovement} fires it to abort
     * the in-flight model turn mid-stream; the pass clears it in a finally. Only
     * one pass runs at a time, so a single controller suffices.
     */
    private improvementAbort: AbortController | undefined;
    /**
     * True when a `cancelImprovement` arrived before its target pass had
     * registered its controller. Because dispatch of `requestImprovement` is
     * queued behind the per-connection ready-chain (server.ts) while the cancel
     * is dispatched out of band, a cancel can land in the gap between the request
     * arriving and the pass actually starting. The pass consumes this flag at
     * start and aborts itself immediately, so an early cancel is never lost.
     */
    private cancelRequested = false;

    /**
     * @param options optional injection points — notably {@link
     * HarnessSessionOptions.clientFactory} for a hermetic test double in place of
     * the real Anthropic client.
     */
    constructor(options: HarnessSessionOptions = {}) {
        this.clientFactory = options.clientFactory ?? defaultClientFactory;
    }

    /**
     * Build a fresh sim on the pinned seed and current scenario, then install
     * the current strategy into it. Every sim rebuild in this session routes
     * through here so the live strategy is never dropped on a rebuild — the one
     * place that guarantees policy survives start/restart/reset/scenario/reseed.
     *
     * @returns the newly built sim with the current strategy installed
     */
    private buildSim(): GridSim {
        const sim = this.createSim();
        // clear telemetry so each freshly built sim's history is scoped to it —
        // covers start-from-idle, restart, reset, and idle scenario/reseed edits.
        this.telemetry.reset();
        return sim;
    }

    /** @returns a fresh sim on the pinned seed and scenario, running the current strategy. */
    private createSim(): GridSim {
        const sim = new GridSim({ seed: this.seed, ...this.scenario });
        sim.setStrategy(this.strategy);
        return sim;
    }

    /**
     * Run a headless shadow sim on the pinned seed, scenario, and current
     * strategy for a fixed horizon and summarize its telemetry. The live sim is
     * untouched, so the workflow can report an "after" observation without
     * fast-forwarding the visible run. Deterministic (ADR-0011): the live run
     * reaches the same state at the same tick.
     *
     * @param horizonTicks how many ticks to advance the shadow sim
     * @returns the telemetry summary over the shadow run
     */
    previewRun(horizonTicks: number): TelemetrySummary {
        const sim = this.createSim();
        const telemetry = new TelemetryStore();
        for (let t = 0; t < horizonTicks; t += 1) {
            sim.step();
            telemetry.record(sim.snapshot());
        }
        return telemetry.summary();
    }

    /**
     * Compile and install the shipped default policy so the sim has behavior from
     * the first tick (default loads at startup; the sim waits idle at its initial
     * state until a run starts, ADR-0016).
     * Async because compilation runs the Langium services; the server awaits this
     * before accepting connections. Idempotent-safe to await once per session.
     *
     * @throws Error if the shipped default fails to compile (a build-time bug)
     */
    async init(): Promise<void> {
        this.strategy = await compileDefaultPolicy();
        this.sim.setStrategy(this.strategy);
    }

    /**
     * Compile and install a new policy (ADR-0024). On success the compiled
     * strategy becomes the last-good and is installed live into the current sim.
     * On failure the last-good strategy stays live and the diagnostics explain
     * what blocked the apply — the sim never crashes on a bad policy (ADR-0015).
     *
     * @param params the WPL policy source to apply
     * @returns ok on success, or the diagnostics that blocked the apply
     */
    async applyPolicy(params: ApplyPolicyParams): Promise<ApplyPolicyResult> {
        const result = await this.compiler.apply(params.dsl);
        if (!result.ok) {
            return { ok: false, diagnostics: result.diagnostics };
        }
        this.strategy = result.strategy;
        this.sim.setStrategy(this.strategy);
        return { ok: true };
    }

    /**
     * Run one fixed six-step improvement pass (ADR-0013, ADR-0025) for a
     * conversational request. Builds an agent context around this session and the
     * client-supplied working draft, runs {@link runWorkflow} with the plan step
     * pinned to {@link PLAN_MODEL}, and forwards each workflow phase
     * onto the subscribe stream as a `workflow` event so the UI can auto-switch
     * panes (ADR-0016). The before/after {@link WorkflowResult} is returned to the
     * caller as the RPC result. One pass per request, no auto-retry (ADR-0013).
     *
     * @param params the user's verbatim request and the working-draft policy
     * @returns the before/after workflow result
     */
    async requestImprovement(
        params: RequestImprovementParams,
    ): Promise<WorkflowResult> {
        this.client ??= this.clientFactory();
        const ctx = createAgentContext(this, params.policySource);
        // one abort controller per pass, driven by cancelImprovement(). Streamed
        // deltas and the abort signal ride the subscribe stream / the model call.
        const abort = new AbortController();
        this.improvementAbort = abort;
        // honor a cancel that raced in ahead of this pass registering its
        // controller (the ready-chain gap): abort at the start line and consume
        // the flag so it can't leak onto a later pass.
        if (this.cancelRequested) {
            this.cancelRequested = false;
            abort.abort();
        }
        try {
            const result = await runWorkflow(this.client, ctx, params.request, {
                model: PLAN_MODEL,
                onPhase: (phase) => this.emit({ kind: "workflow", phase }),
                onLog: (log) => this.logWorkflow(log),
                onDelta: (text) => this.emit({ kind: "agentDelta", text }),
                signal: abort.signal,
            });
            // confirm a cancel took effect so the UI clears its busy state and
            // stops treating streamed deltas as growing (ADR-0025 terminal).
            if (result.cancelled === true) {
                this.emit({ kind: "agentCancelled" });
            }
            return result;
        } catch (cause) {
            // a failed pass (e.g. a rejected API key) is still terminal: log it,
            // emit `reported` so the UI clears its busy state, and rethrow a
            // readable message that the transport returns as the RPC error.
            const message = describeFailure(cause);
            this.logWorkflow({
                level: "error",
                message: `pass failed: ${message}`,
            });
            this.emit({ kind: "workflow", phase: "reported" });
            throw new Error(message, { cause });
        } finally {
            // clear only if still ours — a later pass never adopts our controller.
            if (this.improvementAbort === abort) {
                this.improvementAbort = undefined;
            }
        }
    }

    /**
     * Cancel the in-flight {@link requestImprovement} pass, if any. Aborts the
     * per-pass controller so the streaming model turn stops mid-flight; the pass
     * then unwinds to a cancelled {@link WorkflowResult} (no policy applied, draft
     * left as-is) and emits the {@link cancelImprovement} confirmation on the
     * event stream. A no-op when no pass is running — the caller still gets an ack.
     */
    cancelImprovement(): void {
        if (this.improvementAbort !== undefined) {
            this.improvementAbort.abort();
            return;
        }
        // no pass registered yet — the target request is still queued behind the
        // ready-chain. Remember the intent so the pass aborts the moment it starts.
        this.cancelRequested = true;
    }

    /**
     * Fan a workflow observability line out to both the harness stdout (so an
     * operator watching the server sees the pass unfold and can spot a stall)
     * and the `log` event stream (so the UI activity feed shows the same lines).
     * Always-on: there is no debug gate — a stalling pass with no output is the
     * failure mode this exists to prevent.
     *
     * @param log the level/message/detail line emitted by the workflow
     */
    private logWorkflow(log: WorkflowLog): void {
        const stream = log.level === "error" ? console.error : console.log;
        stream(
            `[harness] ${log.message}${log.detail ? `\n${indent(log.detail)}` : ""}`,
        );
        this.emit({
            kind: "log",
            level: log.level,
            at: Date.now(),
            message: log.message,
            ...(log.detail ? { detail: log.detail } : {}),
        });
    }

    /** @returns the current state snapshot, merging run status over the sim frame. */
    getState(): HarnessState {
        const frame = this.sim.snapshot();
        const state: HarnessState = {
            status: this.status,
            seed: this.seed,
            scenario: this.sim.scenarioConfig(),
            tickIntervalMs: this.tickIntervalMs,
            tick: frame.tick,
            grid: frame.grid,
            robots: frame.robots,
            inputSlot: frame.inputSlot,
            dropoff: frame.dropoff,
            storage: frame.storage,
            orders: frame.orders,
            chargers: frame.chargers,
            inbound: frame.inbound,
            delivered: frame.delivered,
            putAway: frame.putAway,
            expired: frame.expired,
            blockedEvents: frame.blockedEvents,
            totalFulfillmentLatency: frame.totalFulfillmentLatency,
            ...(this.runId === undefined ? {} : { runId: this.runId }),
        };
        return state;
    }

    /**
     * @returns the run's telemetry store (ADR-0017 server-internal). The AI's
     * getTelemetrySummary/queryTelemetry tools read it in-process to build their
     * factual digest; it is never exposed over the WS wire.
     */
    getTelemetry(): TelemetryStore {
        return this.telemetry;
    }

    /** @returns true while the tick loop should be advancing the sim. */
    isRunning(): boolean {
        return this.status === "running";
    }

    /**
     * @returns the wall-clock tick interval (ms) the run is using. The server
     * reads this to time its tick loop and re-reads it after a {@link setSpeed}
     * so a live speed change re-arms the timer at the new cadence.
     */
    getTickIntervalMs(): number {
        return this.tickIntervalMs;
    }

    /**
     * Begin or resume a run, then move to the running state (the server starts
     * the tick timer). Resuming a paused run (status `stopped`) keeps the current
     * sim and run id so it continues from where it left off; starting from `idle`
     * assigns a fresh run id and resets the sim to a new deterministic layout.
     *
     * @returns the state snapshot after starting
     */
    startRun(): HarnessState {
        // resume a paused run without disturbing its sim; only mint a fresh
        // run + sim when starting from idle. The fresh sim uses the PINNED seed
        // (ADR-0011) so a restart replays the identical workload — starting a
        // run never changes the seed; only reseed does.
        if (this.status !== "stopped") {
            this.runCounter += 1;
            this.runId = `run-${this.runCounter}`;
            this.sim = this.buildSim();
        }
        this.status = "running";
        return this.getState();
    }

    /**
     * Restart the run: discard the current sim frame and immediately begin a
     * fresh run on the PINNED seed (ADR-0011), minting a new run id. The
     * presenter scenario dials are RETAINED across a restart — this is a
     * controlled replay with the current configuration, not a reset back to
     * defaults, so dial edits the presenter made stay in effect. Distinct from
     * {@link stopRun} (pause + resume) and {@link resetToIdle} (return to idle
     * without starting).
     *
     * @returns the state snapshot after restarting (running, fresh run id)
     */
    restartRun(): HarnessState {
        this.runCounter += 1;
        this.runId = `run-${this.runCounter}`;
        this.sim = this.buildSim();
        this.status = "running";
        const state = this.getState();
        for (const listener of this.restartListeners) {
            listener();
        }
        return state;
    }

    /**
     * Register a listener fired after every {@link restartRun}.
     *
     * @param listener the callback to invoke on each restart
     * @returns an unsubscribe function
     */
    onRunRestarted(listener: RestartListener): () => void {
        this.restartListeners.add(listener);
        return () => {
            this.restartListeners.delete(listener);
        };
    }

    /**
     * Reset the session to its shipped defaults and immediately begin a fresh
     * run. Unlike {@link restartRun} — which is a controlled replay that RETAINS
     * the presenter's scenario dials, seed, and edited policy — this discards
     * those values: the scenario dials return to defaults, the seed returns to
     * {@link DEFAULT_SEED}, and the strategy is recompiled from the shipped
     * default policy. The renderer resets the editor draft alongside this so the
     * on-screen program matches the reset strategy. Async because recompiling the
     * shipped default runs the Langium pipeline.
     *
     * @returns the state snapshot after resetting (running, fresh run id)
     */
    async resetRun(): Promise<HarnessState> {
        this.scenario = {};
        this.seed = DEFAULT_SEED;
        this.strategy = await compileDefaultPolicy();
        return this.restartRun();
    }

    /**
     * Return the session to idle, discarding the current sim frame so the next
     * {@link startRun} mints a fresh sim on the pinned seed. This is the
     * presenter's "restart for a controlled before/after" path — distinct from
     * {@link stopRun}, which pauses so a start resumes. Rebuilding the sim here
     * (rather than lazily) keeps {@link getState} reporting the reset frame
     * immediately.
     *
     * @returns the state snapshot after resetting
     */
    resetToIdle(): HarnessState {
        this.status = "idle";
        this.runId = undefined;
        this.sim = this.buildSim();
        return this.getState();
    }

    /**
     * Update the scenario dials (IMPL-PART-2-RESOLVED.md §2). Changes are merged
     * over the current dials and take effect on the next start from idle, so an
     * in-progress run is not disturbed mid-flight. A presenter-only control.
     *
     * @param config the dials to change (unspecified dials keep their value)
     * @returns the state snapshot after updating
     */
    setScenario(config: ScenarioConfig): HarnessState {
        this.scenario = { ...this.scenario, ...config };
        // rebuild the idle sim so getState reflects the new dials before a start.
        if (this.status === "idle") {
            this.sim = this.buildSim();
        }
        return this.getState();
    }

    /**
     * Set the presenter speed (tick interval, ms) — a LIVE harness *timing*
     * control, not a sim-model dial: it changes how fast the wall clock advances
     * the sim, never the workload. Unlike the scenario dials it takes effect
     * immediately, in any state: the next snapshot carries the new interval and
     * the server re-arms its running loop to match (see server.ts), so the sim
     * visibly changes pace mid-run. The requested interval is floored to
     * {@link MIN_TICK_INTERVAL_MS}.
     *
     * @param config the speed dial to change (unspecified keeps the value)
     * @returns the state snapshot after updating
     */
    setSpeed(config: SpeedConfig): HarnessState {
        if (config.tickIntervalMs !== undefined) {
            this.tickIntervalMs = Math.max(
                MIN_TICK_INTERVAL_MS,
                config.tickIntervalMs,
            );
        }
        return this.getState();
    }

    /**
     * Re-roll the pinned seed, generating fresh conditions on demand (ADR-0011).
     * This is the presenter's "reseed" control and is deliberately a SEPARATE
     * verb from startRun/stopRun: the AI tool surface wires only the coarse
     * run-control verbs, so the AI can never move the goalposts by changing its
     * own workload. The new seed is a monotonic counter, so reseeding is itself
     * reproducible for scripted demos.
     *
     * @returns the state snapshot after reseeding
     */
    reseed(): HarnessState {
        this.seed += 1;
        // rebuild the idle sim so the new workload is visible immediately; a
        // running/paused sim keeps its frame until the next restart.
        if (this.status === "idle") {
            this.sim = this.buildSim();
        }
        return this.getState();
    }

    /**
     * Pause the current run, retaining the run id and current sim frame so a
     * subsequent {@link startRun} resumes from the same state.
     *
     * @returns the state snapshot after stopping
     */
    stopRun(): HarnessState {
        this.status = "stopped";
        return this.getState();
    }

    /**
     * Advance the sim by one tick and emit a `tick` event with the new state.
     * No-op unless a run is in progress, so a stray timer fire after stop does
     * nothing.
     *
     * @returns the state after the tick, or undefined when not running
     */
    tickOnce(): HarnessState | undefined {
        if (this.status !== "running") {
            return undefined;
        }
        this.sim.step();
        // record the post-step frame so telemetry history tracks the run tick-by-tick.
        this.telemetry.record(this.sim.snapshot());
        const state = this.getState();
        this.emit({ kind: "tick", state });
        return state;
    }

    /**
     * Register an event listener for the subscribe stream.
     *
     * @param listener the callback to invoke on each emitted event
     * @returns an unsubscribe function
     */
    addEventListener(listener: EventListener): () => void {
        this.listeners.add(listener);
        return () => {
            this.listeners.delete(listener);
        };
    }

    /**
     * Emit an event to every registered listener. Used by the tick loop and by
     * the transport to push sim-state updates over the subscribe stream.
     *
     * @param event the event to broadcast
     */
    emit(event: HarnessEvent): void {
        for (const listener of this.listeners) {
            listener(event);
        }
    }

    /**
     * Route a parsed request to a response. The `subscribe` verb is acknowledged
     * here; the actual stream wiring is the transport's responsibility (it calls
     * {@link addEventListener}). No socket is touched in this method.
     *
     * Async because `applyPolicy` runs the Langium compile pipeline; the other
     * verbs resolve immediately.
     *
     * @param request the parsed request envelope
     * @returns the response to send back to the caller
     */
    async dispatch(request: RpcRequest): Promise<RpcResponse> {
        switch (request.method) {
            case "getState":
                return { id: request.id, result: this.getState() };
            case "startRun":
                return { id: request.id, result: this.startRun() };
            case "stopRun":
                return { id: request.id, result: this.stopRun() };
            case "restartRun":
                return { id: request.id, result: this.restartRun() };
            case "resetRun":
                return { id: request.id, result: await this.resetRun() };
            case "setScenario":
                return {
                    id: request.id,
                    result: this.setScenario(
                        (request.params as ScenarioConfig | undefined) ?? {},
                    ),
                };
            case "setSpeed":
                return {
                    id: request.id,
                    result: this.setSpeed(
                        (request.params as SpeedConfig | undefined) ?? {},
                    ),
                };
            case "reseed":
                return { id: request.id, result: this.reseed() };
            case "applyPolicy":
                return {
                    id: request.id,
                    result: await this.applyPolicy(
                        (request.params as ApplyPolicyParams | undefined) ?? {
                            dsl: "",
                        },
                    ),
                };
            case "requestImprovement":
                return {
                    id: request.id,
                    result: await this.requestImprovement(
                        (request.params as
                            | RequestImprovementParams
                            | undefined) ?? { request: "", policySource: "" },
                    ),
                };
            case "cancelImprovement":
                // acks immediately; the actual cancel confirmation arrives as an
                // `agentCancelled` event once the aborted pass unwinds. The
                // transport dispatches this OUTSIDE the per-frame ready-chain so it
                // is not queued behind the in-flight requestImprovement (server.ts).
                this.cancelImprovement();
                return { id: request.id, result: { cancelling: true } };
            case "subscribe":
                // acknowledge; the transport attaches the listener and streams events.
                return {
                    id: request.id,
                    result: { subscribed: true, state: this.getState() },
                };
            default:
                return {
                    id: request.id,
                    error: {
                        code: RPC_METHOD_NOT_FOUND,
                        message: `unknown method: ${String(request.method)}`,
                    },
                };
        }
    }
}

/**
 * Turn a failed pass's error into a short user-facing message. SDK API errors
 * carry a raw JSON body in `message`; prefer the nested human-readable message
 * (e.g. "invalid x-api-key") prefixed with the HTTP status.
 *
 * @param cause the error the pass threw
 * @returns a one-line description of the failure
 */
function describeFailure(cause: unknown): string {
    if (cause instanceof Anthropic.APIError) {
        const body = cause.error as
            | { error?: { message?: unknown } }
            | undefined;
        const detail = body?.error?.message;
        const text = typeof detail === "string" ? detail : cause.message;
        return cause.status !== undefined
            ? `model request failed (${cause.status}): ${text}`
            : `model request failed: ${text}`;
    }
    return cause instanceof Error ? cause.message : String(cause);
}

/** Indent each line of a multi-line detail block under its stdout log line. */
function indent(text: string): string {
    return text
        .split("\n")
        .map((line) => `           ${line}`)
        .join("\n");
}
