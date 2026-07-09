import {
    RPC_METHOD_NOT_FOUND,
    type HarnessEvent,
    type HarnessState,
    type RpcRequest,
    type RpcResponse,
} from "./protocol.js";

/** A listener invoked when the session emits an event on the subscribe stream. */
export type EventListener = (event: HarnessEvent) => void;

/**
 * The pure, transport-free core of the harness. It owns the (stub) run state
 * and turns a parsed {@link RpcRequest} into an {@link RpcResponse} via
 * {@link dispatch}. Keeping this free of any socket dependency is deliberate
 * (CODING_STANDARDS): the request routing is directly unit-testable without a
 * live WebSocket, and the server module is a thin adapter over it.
 */
export class HarnessSession {
    private status: HarnessState["status"] = "idle";
    private tick = 0;
    private runId: string | undefined;
    private runCounter = 0;
    private readonly listeners = new Set<EventListener>();

    /** @returns the current state snapshot. */
    getState(): HarnessState {
        const state: HarnessState = {
            status: this.status,
            tick: this.tick,
            ...(this.runId === undefined ? {} : { runId: this.runId }),
        };
        return state;
    }

    /**
     * Begin a run. Assigns a fresh run id and moves to the running state. This is
     * a stub — the real sim/AI loop is wired in later slices.
     *
     * @returns the state snapshot after starting
     */
    startRun(): HarnessState {
        this.runCounter += 1;
        this.runId = `run-${this.runCounter}`;
        this.status = "running";
        this.tick = 0;
        return this.getState();
    }

    /**
     * Stop the current run, retaining the run id for inspection.
     *
     * @returns the state snapshot after stopping
     */
    stopRun(): HarnessState {
        this.status = "stopped";
        return this.getState();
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
     * Emit an event to every registered listener. Used by the server/transport to
     * push telemetry or sim-state updates; also drives the tracer's confirmation
     * that the subscribe stream is live.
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
