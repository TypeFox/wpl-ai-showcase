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
            expect(event.params.kind).toBe("tick");
            expect(event.params.state.status).toBe("running");
        } finally {
            socket.close();
        }
    });
});
