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

            // stop the per-connection tick loop if it is running.
            const stopTicking = (): void => {
                if (tickTimer !== undefined) {
                    clearInterval(tickTimer);
                    tickTimer = undefined;
                }
            };

            // (re)arm the tick loop at the session's current cadence: one
            // immediate tick to prove the event path end-to-end, then an
            // interval at the effective speed. The test override, when set,
            // pins the cadence regardless of the presenter speed.
            const startTicking = (): void => {
                stopTicking();
                session.tickOnce();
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

                socket.send(encode(session.dispatch(message)));

                // starting a run kicks off the sim tick loop: each fire advances
                // the discrete model one tick and emits the new state on the
                // subscribe stream. An immediate tick proves the event path
                // end-to-end without waiting a full interval.
                // startRun begins/resumes a run; restartRun tears down the
                // current sim and starts a fresh one on the pinned seed at the
                // (possibly changed) speed. Both (re)arm the tick loop, reading
                // the session's current cadence so a speed change applied on
                // restart re-times the loop.
                if (
                    message.method === "startRun" ||
                    message.method === "restartRun"
                ) {
                    startTicking();
                }

                // stopping halts the loop; the final frame stays readable.
                if (message.method === "stopRun") {
                    stopTicking();
                }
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
