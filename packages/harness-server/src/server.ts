import { WebSocketServer, type WebSocket } from "ws";
import { HarnessSession, type MessagesClientFactory } from "./session.js";
import {
    decode,
    encode,
    type RpcNotification,
    type RpcRequest,
    type RpcResponse,
} from "./protocol.js";

/** Options for {@link startHarnessServer}. */
export interface HarnessServerOptions {
    /** Port to bind; `0` (default) asks the OS for an ephemeral port. */
    readonly port?: number;
    /**
     * Fixed milliseconds between sim ticks, overriding the session's presenter
     * speed. Intended for tests that need a deterministic cadence; when omitted
     * the loop uses the session's tick interval so the speed control takes effect.
     */
    readonly tickIntervalMs?: number;
    /**
     * Factory for each connection's plan-step Messages client. Forwarded to the
     * per-connection {@link HarnessSession} so hermetic tests can inject a
     * scripted double (no live key); production omits it and the session builds a
     * real Anthropic client lazily. Server-internal (ADR-0017) — never on the wire.
     */
    readonly clientFactory?: MessagesClientFactory;
}

/** A running harness server, with its bound port and a graceful shutdown. */
export interface RunningHarnessServer {
    /** The actual port the server bound to (resolved even when `0` requested). */
    readonly port: number;
    /** Close all connections and stop listening. */
    close(): Promise<void>;
}

/**
 * Start the harness WebSocket server (ADR-0017). This is the harness's ONLY
 * public interface: a local server speaking the coarse JSON-RPC-like protocol.
 * It owns `ws` and imports nothing from Electron/preload/DOM.
 *
 * Each connection gets its own {@link HarnessSession}. Incoming frames are
 * decoded and dispatched to the session; a `subscribe` request additionally
 * attaches an event listener that streams {@link RpcNotification}s back over
 * the same socket.
 *
 * @param options server options (port)
 * @returns a promise resolving once the server is listening
 */
export function startHarnessServer(
    options: HarnessServerOptions = {},
): Promise<RunningHarnessServer> {
    const requestedPort = options.port ?? 0;
    const tickIntervalOverride = options.tickIntervalMs;
    const clientFactory = options.clientFactory;

    return new Promise((resolve, reject) => {
        const wss = new WebSocketServer({
            port: requestedPort,
            host: "127.0.0.1",
        });

        wss.on("error", reject);

        wss.on("connection", (socket: WebSocket) => {
            const session = new HarnessSession(
                clientFactory ? { clientFactory } : {},
            );
            let unsubscribe: (() => void) | undefined;
            let tickTimer: ReturnType<typeof setInterval> | undefined;

            // compile+install the shipped default so the sim has behavior from
            // the first tick (ADR-0024). Queue incoming frames until init settles
            // so an early request never races the default install; on failure the
            // socket is torn down (a broken shipped default is a build-time bug).
            let ready: Promise<void> = session.init().catch((err: unknown) => {
                socket.send(
                    encode({
                        id: "",
                        error: {
                            code: -32000,
                            message: `harness init failed: ${String(err)}`,
                        },
                    }),
                );
                socket.terminate();
            });

            // dispatch a request, turning a thrown handler error (e.g. a failed
            // model call) into an RPC error response. A rejection must never
            // escape: it would break the ready-chain and crash the process.
            const dispatch = (message: RpcRequest): Promise<RpcResponse> =>
                session.dispatch(message).catch(
                    (err: unknown): RpcResponse => ({
                        id: message.id,
                        error: {
                            code: -32000,
                            message:
                                err instanceof Error
                                    ? err.message
                                    : String(err),
                        },
                    }),
                );

            // stop the per-connection tick loop if it is running.
            const stopTicking = (): void => {
                if (tickTimer !== undefined) {
                    clearInterval(tickTimer);
                    tickTimer = undefined;
                }
            };

            // (re)arm the tick loop at the session's current cadence. On a fresh
            // start (`immediate`) one tick fires right away to prove the event
            // path end-to-end; a live speed re-arm passes `immediate=false` so
            // rescheduling the interval never advances the sim an extra tick.
            // The test override, when set, pins the cadence regardless of speed.
            const startTicking = (immediate: boolean): void => {
                stopTicking();
                if (immediate) {
                    session.tickOnce();
                }
                const intervalMs =
                    tickIntervalOverride ?? session.getTickIntervalMs();
                tickTimer = setInterval(() => {
                    session.tickOnce();
                }, intervalMs);
            };

            // any restart (the verb, resetRun, or the AI workflow mid-pass)
            // mints a fresh running sim; re-arm the loop so it visibly runs from
            // tick 0 even if the previous run was paused or idle.
            const offRestart = session.onRunRestarted(() => {
                startTicking(true);
            });

            socket.on("message", (data) => {
                const decoded = decode(data.toString());
                if (!decoded.ok) {
                    // reply with a response-shaped error using an empty id — the client
                    // cannot correlate a malformed request, but the socket stays alive.
                    socket.send(encode({ id: "", error: decoded.error }));
                    return;
                }

                const message = decoded.message;
                if (!("method" in message) || message.method === "event") {
                    // the server does not expect responses or notifications inbound.
                    return;
                }

                // cancelImprovement MUST bypass the per-frame ready-chain below:
                // an in-flight requestImprovement holds the chain pending for the
                // whole pass, so a cancel queued behind it would never run until
                // the pass it is meant to stop had already finished. Dispatch it
                // immediately and out of band. It only fires the pass's abort
                // controller (a no-op when idle), so it is safe before init too;
                // the cancel *confirmation* still arrives as an `agentCancelled`
                // event once the aborted pass unwinds on the ready-chain.
                if (message.method === "cancelImprovement") {
                    void dispatch(message).then((response) => {
                        socket.send(encode(response));
                    });
                    return;
                }

                // wire the subscribe stream on first subscribe for this connection.
                if (
                    message.method === "subscribe" &&
                    unsubscribe === undefined
                ) {
                    unsubscribe = session.addEventListener((event) => {
                        const notification: RpcNotification = {
                            method: "event",
                            params: event,
                        };
                        socket.send(encode(notification));
                    });
                }

                // serialize handling behind `ready` (and behind the prior frame)
                // so requests are answered in receive order and never before the
                // default policy is installed. dispatch is async (applyPolicy runs
                // the compile pipeline); the sync verbs resolve immediately.
                ready = ready
                    .then(() => dispatch(message))
                    .then((response) => {
                        socket.send(encode(response));

                        // startRun begins/resumes a run and (re)arms the tick loop
                        // at the session's current cadence; restarts re-arm via
                        // onRunRestarted above. An immediate tick in startTicking
                        // proves the event path end-to-end without waiting.
                        if (message.method === "startRun") {
                            startTicking(true);
                        }

                        // setSpeed is a LIVE control: if a run is currently
                        // ticking, re-arm the timer at the new cadence so the sim
                        // changes pace immediately. Re-arm without an extra tick;
                        // when idle/paused there is no timer to re-arm — the
                        // interval applies on start.
                        if (
                            message.method === "setSpeed" &&
                            tickTimer !== undefined
                        ) {
                            startTicking(false);
                        }

                        // stopping halts the loop; the final frame stays readable.
                        if (message.method === "stopRun") {
                            stopTicking();
                        }
                    });
            });

            socket.on("close", () => {
                offRestart();
                stopTicking();
                if (unsubscribe !== undefined) {
                    unsubscribe();
                    unsubscribe = undefined;
                }
            });
        });

        wss.on("listening", () => {
            const address = wss.address();
            if (address === null || typeof address === "string") {
                reject(
                    new Error("harness server bound to an unexpected address"),
                );
                return;
            }
            resolve({
                port: address.port,
                close: () =>
                    new Promise<void>((resolveClose, rejectClose) => {
                        // wss.close() stops accepting new connections but its
                        // callback only fires once every existing client socket
                        // has closed — a half-open/dead peer would hang shutdown
                        // indefinitely. Forcibly tear down each live socket first
                        // so close() can complete promptly.
                        for (const socket of wss.clients) {
                            socket.terminate();
                        }
                        wss.close((err) => {
                            if (err) {
                                rejectClose(err);
                            } else {
                                resolveClose();
                            }
                        });
                    }),
            });
        });
    });
}
