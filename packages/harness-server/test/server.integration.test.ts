import { AuthenticationError } from "@anthropic-ai/sdk";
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
import type { MessagesClient } from "../src/agent/index.js";
import type { Message } from "@anthropic-ai/sdk/resources/messages";
import { hangUntilAbort, scriptedStream } from "./scripted-stream.js";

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

    it("an improvement pass restarts a paused sim and keeps it ticking", async () => {
        const policy =
            'rule "hold" when true { yield }\ndefault { pickupIncomingDelivery() }';
        const toolUse = {
            id: "msg_1",
            type: "message",
            role: "assistant",
            model: "test-model",
            stop_reason: "tool_use",
            stop_sequence: null,
            usage: {},
            content: [
                {
                    type: "tool_use",
                    id: "toolu_1",
                    name: "writePolicy",
                    input: { source: policy },
                },
            ],
        } as unknown as Message;
        const text = {
            ...toolUse,
            id: "msg_2",
            stop_reason: "end_turn",
            content: [{ type: "text", text: "done", citations: null }],
        } as unknown as Message;
        const clientFactory = (): MessagesClient => {
            const queue = [toolUse, text];
            return {
                messages: {
                    create: () => {
                        throw new Error("unused");
                    },
                    stream: () => scriptedStream(queue.shift() as Message),
                },
            };
        };
        server = await startHarnessServer({
            port: 0,
            tickIntervalMs: 20,
            clientFactory,
        });
        const socket = await connect(server.port);

        try {
            await request(socket, { id: "1", method: "startRun" });
            await request(socket, { id: "2", method: "stopRun" });
            await request(socket, {
                id: "3",
                method: "requestImprovement",
                params: { request: "improve", policySource: policy },
            });

            // the restarted run begins near tick 0 (not fast-forwarded) ...
            const first = await request(socket, {
                id: "4",
                method: "getState",
            });
            const firstState = first.result as HarnessState;
            expect(firstState.status).toBe("running");
            expect(firstState.runId).toBe("run-2");
            expect(firstState.tick).toBeLessThan(5);

            // ... and the tick loop was re-armed, so it keeps advancing.
            await new Promise((resolve) => setTimeout(resolve, 150));
            const later = await request(socket, {
                id: "5",
                method: "getState",
            });
            expect((later.result as HarnessState).tick).toBeGreaterThan(
                firstState.tick,
            );
        } finally {
            socket.close();
        }
    });

    it("cancelImprovement is handled while requestImprovement is still in flight", async () => {
        // a plan-step client whose stream hangs until aborted, keeping the pass
        // genuinely in flight so the cancel frame must bypass the ready-chain to
        // be handled at all (server.ts). Injected via the server clientFactory so
        // no live key is touched.
        const client: MessagesClient = {
            messages: {
                create: () => {
                    throw new Error("unused");
                },
                stream: (_params, options) =>
                    hangUntilAbort(
                        options?.signal ?? new AbortController().signal,
                    ),
            },
        };
        server = await startHarnessServer({
            port: 0,
            clientFactory: () => client,
        });
        const socket = await connect(server.port);

        try {
            // collect the agentCancelled confirmation off the event stream.
            const cancelledEvent = new Promise<void>((resolve) => {
                socket.on("message", (data: Buffer) => {
                    const decoded = decode(data.toString());
                    if (
                        decoded.ok &&
                        "method" in decoded.message &&
                        decoded.message.method === "event" &&
                        decoded.message.params.kind === "agentCancelled"
                    ) {
                        resolve();
                    }
                });
            });

            await request(socket, { id: "1", method: "subscribe" });
            await request(socket, { id: "2", method: "startRun" });

            // kick off a pass; DO NOT await it yet — it stays pending in the
            // ready-chain until the cancel lands.
            const improvement = request(socket, {
                id: "3",
                method: "requestImprovement",
                params: { request: "improve", policySource: "" },
            });

            // the cancel ack must come back promptly even though id:3 is pending —
            // this is the ready-chain bypass under test. A timeout here would mean
            // the cancel got queued behind the in-flight pass (the bug).
            const cancelAck = await Promise.race([
                request(socket, { id: "4", method: "cancelImprovement" }),
                new Promise<never>((_r, reject) =>
                    setTimeout(
                        () => reject(new Error("cancel ack was blocked")),
                        2000,
                    ),
                ),
            ]);
            expect(
                (cancelAck.result as { cancelling: boolean }).cancelling,
            ).toBe(true);

            // the confirmation event fires and the pass resolves cancelled.
            await cancelledEvent;
            const result = (await improvement).result as {
                cancelled?: boolean;
                applied: boolean;
            };
            expect(result.cancelled).toBe(true);
            expect(result.applied).toBe(false);
        } finally {
            socket.close();
        }
    });

    it("answers a failed model call with an RPC error and ends the pass", async () => {
        // a plan-step client whose stream rejects like the SDK does on a bad key.
        // the server must reply with a readable error, emit the terminal
        // `reported` phase, and keep serving the connection (no crash).
        const authError = new AuthenticationError(
            401,
            {
                type: "error",
                error: {
                    type: "authentication_error",
                    message: "invalid x-api-key",
                },
            },
            undefined,
            new Headers(),
        );
        const client: MessagesClient = {
            messages: {
                create: () => {
                    throw new Error("unused");
                },
                stream: () => ({
                    on() {
                        return this;
                    },
                    finalMessage: () => Promise.reject(authError),
                }),
            },
        };
        server = await startHarnessServer({
            port: 0,
            clientFactory: () => client,
        });
        const socket = await connect(server.port);

        try {
            // collect the terminal phase off the event stream.
            const reported = new Promise<void>((resolve) => {
                socket.on("message", (data: Buffer) => {
                    const decoded = decode(data.toString());
                    if (
                        decoded.ok &&
                        "method" in decoded.message &&
                        decoded.message.method === "event" &&
                        decoded.message.params.kind === "workflow" &&
                        decoded.message.params.phase === "reported"
                    ) {
                        resolve();
                    }
                });
            });

            await request(socket, { id: "1", method: "subscribe" });
            const response = await request(socket, {
                id: "2",
                method: "requestImprovement",
                params: { request: "improve", policySource: "" },
            });
            expect(response.error?.message).toBe(
                "model request failed (401): invalid x-api-key",
            );
            await reported;

            // the ready-chain survived: later requests are still answered.
            const state = await request(socket, {
                id: "3",
                method: "getState",
            });
            expect(state.error).toBeUndefined();
        } finally {
            socket.close();
        }
    });
});
