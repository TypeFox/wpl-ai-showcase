import {
    decode,
    encode,
    type ApplyPolicyParams,
    type ApplyPolicyResult,
    type HarnessEvent,
    type HarnessState,
    type RequestImprovementParams,
    type RpcMethod,
    type RpcRequest,
    type RpcResponse,
    type ScenarioConfig,
    type SpeedConfig,
    type WireWorkflowResult,
} from "wpl-harness-server/protocol";

/** The connection lifecycle status surfaced to the UI. */
export type ConnectionStatus = "connecting" | "connected" | "disconnected";

/** The minimal socket surface the client needs; native `WebSocket` satisfies it. */
export interface SocketLike {
    send(data: string): void;
    close(): void;
    addEventListener(type: "open", listener: () => void): void;
    addEventListener(type: "close", listener: () => void): void;
    addEventListener(type: "error", listener: () => void): void;
    addEventListener(
        type: "message",
        listener: (event: { data: unknown }) => void,
    ): void;
}

/** Creates a socket for a URL. Defaults to the native `WebSocket`; injectable for tests. */
export type SocketFactory = (url: string) => SocketLike;

/** Options for {@link createHarnessClient}. */
export interface HarnessClientOptions {
    /** Notified whenever the connection status changes. */
    readonly onStatusChange?: (status: ConnectionStatus) => void;
    /** Socket factory override (tests inject a fake). Defaults to native WebSocket. */
    readonly socketFactory?: SocketFactory;
}

/** The public client surface: the coarse control verbs plus the event stream. */
export interface HarnessClient {
    /** The current connection status. */
    readonly status: ConnectionStatus;
    startRun(): Promise<HarnessState>;
    stopRun(): Promise<HarnessState>;
    /**
     * Discard the current run and immediately begin a fresh one on the pinned
     * seed, retaining the presenter scenario dials. A presenter control — the AI
     * tool surface never reaches this seam (ADR-0017).
     */
    restartRun(): Promise<HarnessState>;
    /**
     * Reset the session to its shipped defaults (scenario dials, seed, and
     * strategy) and immediately begin a fresh run. Unlike {@link restartRun},
     * which retains the presenter's edits, this discards them. A presenter
     * control — the AI tool surface never reaches this seam (ADR-0017).
     */
    resetRun(): Promise<HarnessState>;
    getState(): Promise<HarnessState>;
    /**
     * Update the presenter scenario dials (takes effect on the next start). A
     * presenter-only control — NOT part of the AI tool surface (ADR-0011).
     */
    setScenario(config: ScenarioConfig): Promise<HarnessState>;
    /**
     * Set the presenter speed (tick interval); takes effect on the next restart.
     * A harness timing control — NOT part of the AI tool surface (ADR-0011).
     */
    setSpeed(config: SpeedConfig): Promise<HarnessState>;
    /**
     * Re-roll the pinned seed to generate a fresh workload (ADR-0011). This is
     * the human presenter's control; the AI never calls it.
     */
    reseed(): Promise<HarnessState>;
    /**
     * Compile and install a WPL policy as the live strategy (ADR-0015, ADR-0024).
     * On success the new strategy is installed and takes effect on the next
     * restart; on failure the last-good strategy stays live and the returned
     * diagnostics explain what blocked the apply. Used by the presenter Restart
     * to push the current editor draft before replaying the run.
     */
    applyPolicy(params: ApplyPolicyParams): Promise<ApplyPolicyResult>;
    /**
     * Run one scripted six-step improvement pass for the user's verbatim request
     * (ADR-0025). Resolves with the before/after findings report; phase
     * transitions arrive out-of-band on the {@link subscribe} stream as
     * `workflow` events so the UI can auto-switch panes (ADR-0016).
     */
    requestImprovement(
        params: RequestImprovementParams,
    ): Promise<WireWorkflowResult>;
    /**
     * Cancel the in-flight improvement pass, if any. Acks promptly; the pass it
     * stops resolves its {@link requestImprovement} promise with a cancelled
     * result and an `agentCancelled` event arrives on the {@link subscribe}
     * stream. A no-op (still acked) when no pass is running.
     */
    cancelImprovement(): Promise<{ readonly cancelling: boolean }>;
    /** Subscribe to the server event stream; returns an unsubscribe function. */
    subscribe(onEvent: (event: HarnessEvent) => void): () => void;
    /** Close the underlying socket. */
    close(): void;
}

/** The default socket factory using the browser-native WebSocket global. */
const defaultSocketFactory: SocketFactory = (url) =>
    new WebSocket(url) as unknown as SocketLike;

/**
 * Create a harness client bound to a WebSocket URL. Requests are correlated to
 * responses by a monotonically increasing id; the event stream is delivered to
 * subscribers. Pure framing/correlation is kept free of any DOM specifics (the
 * socket is injectable) so it is directly unit-testable.
 *
 * @param url the harness server URL, e.g. `ws://localhost:8787`
 * @param options status callback and optional socket factory
 * @returns the connected client
 */
export function createHarnessClient(
    url: string,
    options: HarnessClientOptions = {},
): HarnessClient {
    const factory = options.socketFactory ?? defaultSocketFactory;
    const socket = factory(url);

    let status: ConnectionStatus = "connecting";
    let nextId = 0;
    const pending = new Map<string, (response: RpcResponse) => void>();
    const eventListeners = new Set<(event: HarnessEvent) => void>();

    // outbound frames are buffered until the socket is open. Calling
    // `WebSocket.send` while the socket is still `CONNECTING` throws an
    // `InvalidStateError` DOMException, and the React effect subscribes before
    // the `open` event fires — so we queue here and flush on open.
    let open = false;
    const outbox: string[] = [];

    // send now if open, otherwise buffer for the flush on open.
    const send = (frame: string): void => {
        if (open) {
            socket.send(frame);
            return;
        }
        outbox.push(frame);
    };

    const setStatus = (next: ConnectionStatus): void => {
        status = next;
        options.onStatusChange?.(next);
    };

    socket.addEventListener("open", () => {
        open = true;
        setStatus("connected");
        // flush anything queued while connecting.
        for (const frame of outbox) {
            socket.send(frame);
        }
        outbox.length = 0;
    });
    // settle every in-flight call with an error so a dropped connection never
    // leaves a caller (e.g. a running improvement pass) waiting forever.
    const failPending = (): void => {
        for (const [id, resolve] of pending) {
            resolve({
                id,
                error: { code: -32000, message: "harness connection lost" },
            });
        }
        pending.clear();
    };
    socket.addEventListener("close", () => {
        open = false;
        setStatus("disconnected");
        failPending();
    });
    socket.addEventListener("error", () => {
        open = false;
        setStatus("disconnected");
        failPending();
    });
    socket.addEventListener("message", (event) => {
        if (typeof event.data !== "string") {
            return;
        }
        const decoded = decode(event.data);
        if (!decoded.ok) {
            return;
        }
        const message = decoded.message;
        if ("method" in message && message.method === "event") {
            for (const listener of eventListeners) {
                listener(message.params);
            }
            return;
        }
        if ("id" in message) {
            const resolve = pending.get(message.id);
            if (resolve !== undefined) {
                pending.delete(message.id);
                resolve(message as RpcResponse);
            }
        }
    });

    // send a request and resolve with its correlated result (or reject on error).
    // most coarse verbs resolve to a `HarnessState`; `requestImprovement` resolves
    // to a `WireWorkflowResult`, hence the result type parameter (default state).
    const call = <T = HarnessState>(
        method: RpcMethod,
        params?: unknown,
    ): Promise<T> => {
        const id = String(nextId++);
        const request: RpcRequest =
            params === undefined ? { id, method } : { id, method, params };
        return new Promise<T>((resolve, reject) => {
            pending.set(id, (response) => {
                if (response.error !== undefined) {
                    reject(new Error(response.error.message));
                    return;
                }
                resolve(response.result as T);
            });
            send(encode(request));
        });
    };

    return {
        get status(): ConnectionStatus {
            return status;
        },
        startRun: () => call("startRun"),
        stopRun: () => call("stopRun"),
        restartRun: () => call("restartRun"),
        resetRun: () => call("resetRun"),
        getState: () => call("getState"),
        setScenario: (config) => call("setScenario", config),
        setSpeed: (config) => call("setSpeed", config),
        reseed: () => call("reseed"),
        applyPolicy: (params) => call<ApplyPolicyResult>("applyPolicy", params),
        requestImprovement: (params) =>
            call<WireWorkflowResult>("requestImprovement", params),
        cancelImprovement: () =>
            call<{ readonly cancelling: boolean }>("cancelImprovement"),
        subscribe: (onEvent) => {
            eventListeners.add(onEvent);
            send(encode({ id: String(nextId++), method: "subscribe" }));
            return () => {
                eventListeners.delete(onEvent);
            };
        },
        close: () => socket.close(),
    };
}
