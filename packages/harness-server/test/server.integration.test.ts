import { afterEach, describe, expect, it } from "vitest";
import { WebSocket } from "ws";
import {
    startHarnessServer,
    type RunningHarnessServer,
} from "../src/server.js";
import {
    decode,
    encode,
    type HarnessState,
    type RpcNotification,
    type RpcRequest,
    type RpcResponse,
} from "../src/protocol.js";

let server: RunningHarnessServer | undefined;

afterEach(async () => {
    if (server !== undefined) {
        await server.close();
        server = undefined;
    }
});

/** Open a ws client and resolve once the connection is established. */
function connect(port: number): Promise<WebSocket> {
    return new Promise((resolve, reject) => {
        const socket = new WebSocket(`ws://127.0.0.1:${port}`);
        socket.on("open", () => resolve(socket));
        socket.on("error", reject);
    });
}

/** Send a request and resolve with the correlated response for its id. */
function request(socket: WebSocket, req: RpcRequest): Promise<RpcResponse> {
    return new Promise((resolve, reject) => {
        const onMessage = (data: Buffer): void => {
            const decoded = decode(data.toString());
            if (!decoded.ok) {
                reject(new Error(decoded.error.message));
                return;
            }
            const message = decoded.message;
            if ("id" in message && message.id === req.id) {
                socket.off("message", onMessage);
                resolve(message as RpcResponse);
            }
        };
        socket.on("message", onMessage);
        socket.send(encode(req));
    });
}

describe("harness server integration", () => {
    it("serves startRun -> getState -> subscribe over a real socket", async () => {
        server = await startHarnessServer({ port: 0 });
        expect(server.port).toBeGreaterThan(0);

        const socket = await connect(server.port);
        try {
            const started = await request(socket, {
                id: "1",
                method: "startRun",
            });
            expect((started.result as HarnessState).status).toBe("running");

            const state = await request(socket, {
                id: "2",
                method: "getState",
            });
            expect((state.result as HarnessState).status).toBe("running");

            const subscribed = await request(socket, {
                id: "3",
                method: "subscribe",
            });
            expect(
                (subscribed.result as { subscribed: boolean }).subscribed,
            ).toBe(true);
        } finally {
            socket.close();
        }
    });

    it("streams a tick event to a subscribed client after startRun", async () => {
        server = await startHarnessServer({ port: 0 });
        const socket = await connect(server.port);

        try {
            const eventReceived = new Promise<RpcNotification>((resolve) => {
                socket.on("message", (data: Buffer) => {
                    const decoded = decode(data.toString());
                    if (
                        decoded.ok &&
                        "method" in decoded.message &&
                        decoded.message.method === "event"
                    ) {
                        resolve(decoded.message);
                    }
                });
            });

            await request(socket, { id: "1", method: "subscribe" });
            await request(socket, { id: "2", method: "startRun" });

            const event = await eventReceived;
            const payload = event.params;
            expect(payload.kind).toBe("tick");
            if (payload.kind !== "tick") {
                throw new Error("expected a tick event");
            }
            expect(payload.state.status).toBe("running");
        } finally {
            socket.close();
        }
    });

    it("applies a policy over the wire and rejects a bad one with diagnostics", async () => {
        server = await startHarnessServer({ port: 0 });
        const socket = await connect(server.port);

        try {
            // a valid policy compiles and installs: ok, no diagnostics.
            const ok = await request(socket, {
                id: "1",
                method: "applyPolicy",
                params: {
                    dsl: `rule "hold" when true { yield }\ndefault { pickupIncomingDelivery() }`,
                },
            });
            expect((ok.result as { ok: boolean }).ok).toBe(true);

            // a syntactically broken policy fails with diagnostics; the last-good
            // strategy stays live server-side (the sim never crashes).
            const bad = await request(socket, {
                id: "2",
                method: "applyPolicy",
                params: { dsl: `rule "broken" when { charge() }` },
            });
            const badResult = bad.result as {
                ok: boolean;
                diagnostics?: readonly unknown[];
            };
            expect(badResult.ok).toBe(false);
            expect(badResult.diagnostics?.length).toBeGreaterThan(0);

            // the server is still healthy: a subsequent run starts normally.
            const started = await request(socket, {
                id: "3",
                method: "startRun",
            });
            expect((started.result as HarnessState).status).toBe("running");
        } finally {
            socket.close();
        }
    });

    it("applies setSpeed live: the running loop keeps ticking at the new cadence", async () => {
        // a fast tick override keeps the test quick; the presenter speed still
        // flows onto the snapshot and the loop stays live after the re-arm.
        server = await startHarnessServer({ port: 0, tickIntervalMs: 5 });
        const socket = await connect(server.port);

        try {
            await request(socket, { id: "1", method: "subscribe" });
            await request(socket, { id: "2", method: "startRun" });

            // change speed mid-run; the response carries the new interval.
            const changed = await request(socket, {
                id: "3",
                method: "setSpeed",
                params: { tickIntervalMs: 100 },
            });
            const changedState = changed.result as HarnessState;
            expect(changedState.status).toBe("running");
            expect(changedState.tickIntervalMs).toBe(100);

            // the loop is still live: a tick event arrives after the re-arm and
            // carries the new interval on its snapshot.
            const tickAfter = await new Promise<HarnessState>((resolve) => {
                const onMessage = (data: Buffer): void => {
                    const decoded = decode(data.toString());
                    if (
                        decoded.ok &&
                        "method" in decoded.message &&
                        decoded.message.method === "event" &&
                        decoded.message.params.kind === "tick"
                    ) {
                        socket.off("message", onMessage);
                        resolve(decoded.message.params.state);
                    }
                };
                socket.on("message", onMessage);
            });
            expect(tickAfter.status).toBe("running");
            expect(tickAfter.tickIntervalMs).toBe(100);
        } finally {
            socket.close();
        }
    });
});
