import {
    RPC_METHOD_NOT_FOUND,
    type HarnessEvent,
    type HarnessState,
    type RpcRequest,
    type RpcResponse,
} from "./protocol.js";
import { GridSim } from "./sim.js";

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
    private sim = new GridSim();
    private readonly listeners = new Set<EventListener>();

    /** @returns the current state snapshot, merging run status over the sim frame. */
    getState(): HarnessState {
        const frame = this.sim.snapshot();
        const state: HarnessState = {
            status: this.status,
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
     * Begin a run. Assigns a fresh run id, resets the sim to a new deterministic
     * layout, and moves to the running state. The server starts the tick timer.
     *
     * @returns the state snapshot after starting
     */
    startRun(): HarnessState {
        this.runCounter += 1;
        this.runId = `run-${this.runCounter}`;
        this.status = "running";
        this.sim = new GridSim({ seed: this.runCounter });
        return this.getState();
    }

    /**
     * Stop the current run, retaining the run id and final sim frame for
     * inspection.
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
