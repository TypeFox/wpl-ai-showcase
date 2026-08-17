import { describe, expect, it } from "vitest";
import { createHarnessClient, type SocketLike } from "../src/index.js";
import {
    decode,
    encode,
    type RpcNotification,
    type RpcRequest,
} from "wpl-harness-server/protocol";

/**
 * A controllable fake socket that records sent frames and lets a test drive the
 * open/message/close events, exercising the client's framing and id-correlation
 * without a real network.
 */
class FakeSocket implements SocketLike {
    readonly sent: string[] = [];
    private openHandlers: Array<() => void> = [];
    private closeHandlers: Array<() => void> = [];
    private messageHandlers: Array<(event: { data: unknown }) => void> = [];

    /** Whether the socket has fired `open`; mirrors `WebSocket.readyState`. */
    private isOpen = false;

    send(data: string): void {
        // native WebSocket throws `InvalidStateError` if send is called while
        // still CONNECTING; the fake reproduces that so the buffering is tested.
        if (!this.isOpen) {
            throw new DOMException("still connecting", "InvalidStateError");
        }
        this.sent.push(data);
    }

    close(): void {
        for (const handler of this.closeHandlers) {
            handler();
        }
    }

    addEventListener(type: string, listener: unknown): void {
        if (type === "open") {
            this.openHandlers.push(listener as () => void);
        } else if (type === "close") {
            this.closeHandlers.push(listener as () => void);
        } else if (type === "message") {
            this.messageHandlers.push(
                listener as (event: { data: unknown }) => void,
            );
        }
        // "error" handlers are unused by these tests.
    }

    fireOpen(): void {
        this.isOpen = true;
        for (const handler of this.openHandlers) {
            handler();
        }
    }

    fireMessage(data: string): void {
        for (const handler of this.messageHandlers) {
            handler({ data });
        }
    }

    /** The last sent frame, decoded as a request. */
    lastRequest(): RpcRequest {
        const raw = this.sent[this.sent.length - 1];
        const decoded = decode(raw);
        if (!decoded.ok || !("method" in decoded.message)) {
            throw new Error("last frame was not a request");
        }
        return decoded.message as RpcRequest;
    }
}

describe("createHarnessClient", () => {
    it("reports connected on open and disconnected on close", () => {
        const socket = new FakeSocket();
        const statuses: string[] = [];
        const client = createHarnessClient("ws://test", {
            socketFactory: () => socket,
            onStatusChange: (s) => statuses.push(s),
        });

        expect(client.status).toBe("connecting");
        socket.fireOpen();
        expect(client.status).toBe("connected");
        client.close();
        expect(client.status).toBe("disconnected");
        expect(statuses).toEqual(["connected", "disconnected"]);
    });

    it("buffers frames sent before open and flushes them on open", () => {
        const socket = new FakeSocket();
        const client = createHarnessClient("ws://test", {
            socketFactory: () => socket,
        });

        // subscribing while still connecting must not throw, and must not send
        // yet — the native WebSocket would reject a send in CONNECTING state.
        expect(() => client.subscribe(() => {})).not.toThrow();
        expect(socket.sent).toHaveLength(0);

        // on open the buffered subscribe frame is flushed.
        socket.fireOpen();
        expect(socket.lastRequest().method).toBe("subscribe");
    });

    it("correlates a response to its request by id", async () => {
        const socket = new FakeSocket();
        const client = createHarnessClient("ws://test", {
            socketFactory: () => socket,
        });
        socket.fireOpen();

        const pending = client.getState();
        const request = socket.lastRequest();
        expect(request.method).toBe("getState");

        socket.fireMessage(
            encode({ id: request.id, result: { status: "idle", tick: 0 } }),
        );
        await expect(pending).resolves.toEqual({ status: "idle", tick: 0 });
    });

    it("sends setScenario dials as request params", async () => {
        const socket = new FakeSocket();
        const client = createHarnessClient("ws://test", {
            socketFactory: () => socket,
        });
        socket.fireOpen();

        void client.setScenario({ robotCount: 4, orderCount: 6 });
        const request = socket.lastRequest();
        expect(request.method).toBe("setScenario");
        expect(request.params).toEqual({ robotCount: 4, orderCount: 6 });
    });

    it("sends reseed with no params (presenter-only control)", () => {
        const socket = new FakeSocket();
        const client = createHarnessClient("ws://test", {
            socketFactory: () => socket,
        });
        socket.fireOpen();

        void client.reseed();
        const request = socket.lastRequest();
        expect(request.method).toBe("reseed");
        expect(request.params).toBeUndefined();
    });

    it("sends setSpeed with the tick interval as request params", async () => {
        const socket = new FakeSocket();
        const client = createHarnessClient("ws://test", {
            socketFactory: () => socket,
        });
        socket.fireOpen();

        void client.setSpeed({ tickIntervalMs: 125 });
        const request = socket.lastRequest();
        expect(request.method).toBe("setSpeed");
        expect(request.params).toEqual({ tickIntervalMs: 125 });
    });

    it("sends restartRun with no params (presenter-only control)", () => {
        const socket = new FakeSocket();
        const client = createHarnessClient("ws://test", {
            socketFactory: () => socket,
        });
        socket.fireOpen();

        void client.restartRun();
        const request = socket.lastRequest();
        expect(request.method).toBe("restartRun");
        expect(request.params).toBeUndefined();
    });

    it("sends resetRun with no params (presenter-only control)", () => {
        const socket = new FakeSocket();
        const client = createHarnessClient("ws://test", {
            socketFactory: () => socket,
        });
        socket.fireOpen();

        void client.resetRun();
        const request = socket.lastRequest();
        expect(request.method).toBe("resetRun");
        expect(request.params).toBeUndefined();
    });

    it("rejects when the response carries an error", async () => {
        const socket = new FakeSocket();
        const client = createHarnessClient("ws://test", {
            socketFactory: () => socket,
        });
        socket.fireOpen();

        const pending = client.startRun();
        const request = socket.lastRequest();
        socket.fireMessage(
            encode({
                id: request.id,
                error: { code: -32601, message: "nope" },
            }),
        );
        await expect(pending).rejects.toThrow("nope");
    });

    it("sends requestImprovement params and resolves the workflow result", async () => {
        const socket = new FakeSocket();
        const client = createHarnessClient("ws://test", {
            socketFactory: () => socket,
        });
        socket.fireOpen();

        const pending = client.requestImprovement({
            request: "improve delivery",
            policySource: "policy {}",
        });
        const request = socket.lastRequest();
        expect(request.method).toBe("requestImprovement");
        expect(request.params).toEqual({
            request: "improve delivery",
            policySource: "policy {}",
        });

        const result = {
            request: "improve delivery",
            before: null,
            after: null,
            horizonTicks: 0,
            plan: {
                finalText: "",
                toolCalls: [],
                tries: 0,
                diagnosticsCleared: true,
                remainingDiagnostics: [],
            },
            applied: false,
            reportText: "before/after findings",
        };
        socket.fireMessage(encode({ id: request.id, result }));
        await expect(pending).resolves.toEqual(result);
    });

    it("delivers workflow phase events to subscribers for the auto-switch", () => {
        const socket = new FakeSocket();
        const client = createHarnessClient("ws://test", {
            socketFactory: () => socket,
        });
        socket.fireOpen();

        const phases: string[] = [];
        client.subscribe((event) => {
            if (event.kind === "workflow") {
                phases.push(event.phase);
            }
        });

        const notification: RpcNotification = {
            method: "event",
            params: { kind: "workflow", phase: "editing" },
        };
        socket.fireMessage(encode(notification));
        expect(phases).toEqual(["editing"]);
    });

    it("delivers event-stream notifications to subscribers", () => {
        const socket = new FakeSocket();
        const client = createHarnessClient("ws://test", {
            socketFactory: () => socket,
        });
        socket.fireOpen();

        const events: string[] = [];
        client.subscribe((event) => events.push(event.kind));
        // the subscribe request must have been sent.
        expect(socket.lastRequest().method).toBe("subscribe");

        const notification: RpcNotification = {
            method: "event",
            params: {
                kind: "tick",
                state: {
                    status: "running",
                    seed: 1,
                    scenario: {
                        robotCount: 0,
                        chargerCount: 0,
                        batteryDrainPerTick: 0.2,
                        chargePerTick: 5,
                        storageCapacity: 1,
                        orderTtlTicks: 200,
                        orderCount: 12,
                        storageContainerCount: 24,
                        carryCapacity: 1,
                        recomputePathAfterTicks: 8,
                    },
                    tickIntervalMs: 250,
                    tick: 1,
                    grid: { width: 256, height: 256 },
                    robots: [],
                    inputSlot: {
                        x: 0,
                        y: 0,
                    },
                    chargers: [],
                    inbound: [],
                    putAway: 0,
                    delivered: 0,
                    expired: 0,
                    blockedEvents: 0,
                    totalFulfillmentLatency: 0,
                    dropoff: [],
                    orders: [],
                    storage: [],
                    runId: undefined,
                },
            },
        };
        socket.fireMessage(encode(notification));
        expect(events).toEqual(["tick"]);
    });
});
