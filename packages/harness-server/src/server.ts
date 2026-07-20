import { WebSocketServer, type WebSocket } from "ws";
import { HarnessSession } from "./session.js";
import { decode, encode, type RpcNotification } from "./protocol.js";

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

    return new Promise((resolve, reject) => {
        const wss = new WebSocketServer({
            port: requestedPort,
            host: "127.0.0.1",
        });

        wss.on("error", reject);

        wss.on("connection", (socket: WebSocket) => {
            const session = new HarnessSession();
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
                    .then(() => session.dispatch(message))
                    .then((response) => {
                        socket.send(encode(response));

                        // startRun begins/resumes a run and restartRun tears down
                        // the current sim to start a fresh one; both (re)arm the
                        // tick loop, reading the session's current cadence. An
                        // immediate tick in startTicking proves the event path
                        // end-to-end without waiting a full interval.
                        if (
                            message.method === "startRun" ||
                            message.method === "restartRun"
                        ) {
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
