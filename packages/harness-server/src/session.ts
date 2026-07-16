import {
    RPC_METHOD_NOT_FOUND,
    type HarnessEvent,
    type HarnessState,
    type RpcRequest,
    type RpcResponse,
    type ScenarioConfig,
    type SpeedConfig,
} from "./protocol.js";
import { GridSim } from "./sim.js";

/** Default wall-clock tick interval (ms); the 1x speed. */
export const DEFAULT_TICK_INTERVAL_MS = 250;

/** Floor on the tick interval (ms) — the fastest speed the presenter can select. */
export const MIN_TICK_INTERVAL_MS = 10;

/** A listener invoked when the session emits an event on the subscribe stream. */
export type EventListener = (event: HarnessEvent) => void;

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
    private seed = 1;
    /** The presenter-tunable scenario dials, applied on the next start from idle. */
    private scenario: ScenarioConfig = {};
    /**
     * The presenter-selected tick interval (ms). This is the PENDING value; like
     * the scenario dials it is baked into {@link effectiveTickIntervalMs} on the
     * next start/restart so an in-progress run's cadence is not disturbed.
     */
    private tickIntervalMs = DEFAULT_TICK_INTERVAL_MS;
    /**
     * The tick interval the current run is actually using. The server times its
     * loop from this and the renderer interpolates to it, so both stay in sync
     * even while a not-yet-applied speed edit sits in {@link tickIntervalMs}.
     */
    private effectiveTickIntervalMs = DEFAULT_TICK_INTERVAL_MS;
    private sim = new GridSim({ seed: this.seed });
    private readonly listeners = new Set<EventListener>();

    /** @returns the current state snapshot, merging run status over the sim frame. */
    getState(): HarnessState {
        const frame = this.sim.snapshot();
        const state: HarnessState = {
            status: this.status,
            seed: this.seed,
            scenario: this.sim.scenarioConfig(),
            tickIntervalMs: this.effectiveTickIntervalMs,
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

    /** @returns true while the tick loop should be advancing the sim. */
    isRunning(): boolean {
        return this.status === "running";
    }

    /**
     * @returns the wall-clock tick interval (ms) the current run is using. The
     * server reads this to time its tick loop, so a restart at a new speed
     * re-arms the timer at the freshly applied cadence.
     */
    getTickIntervalMs(): number {
        return this.effectiveTickIntervalMs;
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
            this.sim = new GridSim({ seed: this.seed, ...this.scenario });
            // bake the pending speed into this fresh run; resuming a paused run
            // (the else path) keeps its cadence untouched.
            this.effectiveTickIntervalMs = this.tickIntervalMs;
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
        this.sim = new GridSim({ seed: this.seed, ...this.scenario });
        // apply the pending speed so a restart is how a new speed takes effect.
        this.effectiveTickIntervalMs = this.tickIntervalMs;
        this.status = "running";
        return this.getState();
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
        this.sim = new GridSim({ seed: this.seed, ...this.scenario });
        this.effectiveTickIntervalMs = this.tickIntervalMs;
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
            this.sim = new GridSim({ seed: this.seed, ...this.scenario });
        }
        return this.getState();
    }

    /**
     * Set the presenter speed (tick interval, ms). A harness *timing* control,
     * not a sim-model dial: it changes how fast the wall clock advances the sim,
     * never the workload. Like the scenario dials it takes effect on the next
     * restart, so the presenter changes speed and restarts to see it — an
     * in-progress run's cadence (and its interpolation) is left undisturbed.
     * The requested interval is floored to {@link MIN_TICK_INTERVAL_MS}.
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
        // reflect the new speed immediately on the idle snapshot (there is no
        // in-progress run to disturb), mirroring setScenario's idle behavior.
        if (this.status === "idle") {
            this.effectiveTickIntervalMs = this.tickIntervalMs;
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
            this.sim = new GridSim({ seed: this.seed, ...this.scenario });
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
     * @param request the parsed request envelope
     * @returns the response to send back to the caller
     */
    dispatch(request: RpcRequest): RpcResponse {
        switch (request.method) {
            case "getState":
                return { id: request.id, result: this.getState() };
            case "startRun":
                return { id: request.id, result: this.startRun() };
            case "stopRun":
                return { id: request.id, result: this.stopRun() };
            case "restartRun":
                return { id: request.id, result: this.restartRun() };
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
