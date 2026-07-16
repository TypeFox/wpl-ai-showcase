import { describe, expect, it } from "vitest";
import {
    RPC_METHOD_NOT_FOUND,
    RPC_PARSE_ERROR,
    decode,
    encode,
    type RpcNotification,
    type RpcRequest,
    type RpcResponse,
} from "../src/protocol.js";

describe("protocol encode/decode", () => {
    it("round-trips a request", () => {
        const request: RpcRequest = { id: "1", method: "startRun" };
        const decoded = decode(encode(request));
        expect(decoded.ok).toBe(true);
        if (decoded.ok) {
            expect(decoded.message).toEqual(request);
        }
    });

    it("round-trips a response", () => {
        const response: RpcResponse = {
            id: "1",
            result: { status: "running", tick: 0 },
        };
        const decoded = decode(encode(response));
        expect(decoded.ok).toBe(true);
        if (decoded.ok) {
            expect(decoded.message).toEqual(response);
        }
    });

    it("round-trips an event notification", () => {
        const notification: RpcNotification = {
            method: "event",
            params: {
                kind: "tick",
                state: {
                    status: "running",
                    seed: 1,
                    scenario: {
                        robotCount: 8,
                        chargerCount: 3,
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
                    tick: 3,
                    grid: { width: 256, height: 256 },
                    robots: [
                        { id: 0, x: 1, y: 2, activity: "idle", battery: 100 },
                    ],
                    inputSlot: { x: 128, y: 0 },
                    dropoff: [{ x: 128, y: 255 }],
                    storage: [
                        { id: 0, x: 10, y: 10, items: ["red"], capacity: 6 },
                    ],
                    orders: [
                        {
                            id: 0,
                            color: "red",
                            claimed: false,
                            ttlRemaining: 200,
                            value: 1,
                        },
                    ],
                    chargers: [{ id: 0, x: 0, y: 255 }],
                    inbound: [{ id: 0, color: "blue", claimed: false }],
                    delivered: 0,
                    putAway: 0,
                    expired: 0,
                    blockedEvents: 0,
                    totalFulfillmentLatency: 0,
                },
            },
        };
        const decoded = decode(encode(notification));
        expect(decoded.ok).toBe(true);
        if (decoded.ok) {
            expect(decoded.message).toEqual(notification);
        }
    });

    it("reports a parse error for invalid JSON", () => {
        const decoded = decode("{not json");
        expect(decoded.ok).toBe(false);
        if (!decoded.ok) {
            expect(decoded.error.code).toBe(RPC_PARSE_ERROR);
        }
    });

    it("reports method-not-found for an unknown method", () => {
        const decoded = decode(JSON.stringify({ id: "1", method: "explode" }));
        expect(decoded.ok).toBe(false);
        if (!decoded.ok) {
            expect(decoded.error.code).toBe(RPC_METHOD_NOT_FOUND);
        }
    });

    it("rejects a request missing a string id", () => {
        const decoded = decode(JSON.stringify({ method: "getState" }));
        expect(decoded.ok).toBe(false);
    });
});
