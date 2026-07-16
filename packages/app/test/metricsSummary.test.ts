import { describe, expect, test } from "vitest";
import type { HarnessState } from "wpl-harness-server/protocol";
import { summarizeMetrics } from "../src/renderer/src/sim/metricsSummary";

const state = (over: Partial<HarnessState>): HarnessState => ({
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
    tick: 0,
    grid: { width: 8, height: 8 },
    robots: [],
    inputSlot: { x: 0, y: 0 },
    dropoff: [],
    storage: [],
    orders: [],
    chargers: [],
    inbound: [],
    delivered: 0,
    putAway: 0,
    expired: 0,
    blockedEvents: 0,
    totalFulfillmentLatency: 0,
    ...over,
});

describe("summarizeMetrics", () => {
    test("returns four groups and never a single headline scalar", () => {
        const groups = summarizeMetrics(undefined);
        expect(groups).toHaveLength(4);
        expect(groups.map((g) => g.title)).toEqual([
            "Orders / service",
            "Battery health",
            "Throughput / flow",
            "Motion / congestion",
        ]);
    });

    test("shows em dashes for every group before the first snapshot", () => {
        const groups = summarizeMetrics(undefined);
        for (const group of groups) {
            expect(group.value).toBe("—");
        }
    });

    test("averages battery and counts charging + dead robots", () => {
        const groups = summarizeMetrics(
            state({
                robots: [
                    { id: 0, x: 0, y: 0, activity: "charging", battery: 40 },
                    { id: 1, x: 1, y: 0, activity: "idle", battery: 80 },
                    { id: 2, x: 2, y: 0, activity: "dead", battery: 0 },
                ],
            }),
        );
        const battery = groups[1];
        expect(battery?.title).toBe("Battery health");
        // avg = round((40 + 80 + 0) / 3) = 40.
        expect(battery?.value).toContain("40%");
        expect(battery?.value).toContain("1 chg");
        expect(battery?.value).toContain("1 dead");
    });

    test("surfaces put-away throughput, occupancy, and inbound backlog", () => {
        const groups = summarizeMetrics(
            state({
                putAway: 7,
                inbound: [
                    { id: 0, color: "red", claimed: false },
                    { id: 1, color: "blue", claimed: false },
                ],
                storage: [
                    {
                        id: 0,
                        x: 0,
                        y: 0,
                        items: ["red", "blue"],
                        capacity: 6,
                    },
                ],
            }),
        );
        const flow = groups[2];
        expect(flow?.value).toContain("7 stored");
        expect(flow?.value).toContain("2 inbound");
        expect(flow?.value).toContain("% full");
    });

    test("surfaces order metrics with rates and fulfillment pct", () => {
        const groups = summarizeMetrics(
            state({
                tick: 600,
                delivered: 5,
                expired: 1,
                totalFulfillmentLatency: 500,
                orders: [
                    {
                        id: 0,
                        color: "red",
                        claimed: false,
                        ttlRemaining: 100,
                        value: 1,
                    },
                ],
            }),
        );
        const orders = groups[0];
        // 5 delivered / 1 minute = 5/m, 1 expired / 1 min = 1/m
        expect(orders?.value).toContain("5.0/m done");
        expect(orders?.value).toContain("1.0/m exp");
        // fulfillment rate: 5 / (5+1) = 83%
        expect(orders?.value).toContain("83%");
        // avg latency: 500 / 5 = 100t
        expect(orders?.value).toContain("100t avg");
    });

    test("surfaces motion/congestion with utilization and blocked rate", () => {
        const groups = summarizeMetrics(
            state({
                tick: 600,
                robots: [
                    { id: 0, x: 0, y: 0, activity: "toPickup", battery: 80 },
                    { id: 1, x: 1, y: 0, activity: "idle", battery: 80 },
                ],
                blockedEvents: 12,
            }),
        );
        const motion = groups[3];
        // 1 active / 2 alive = 50% util
        expect(motion?.value).toContain("50% util");
        // 12 blocked / 1 minute = 12/m
        expect(motion?.value).toContain("12");
        expect(motion?.value).toContain("blk");
    });

    test("handles an empty fleet without dividing by zero", () => {
        const groups = summarizeMetrics(state({ robots: [] }));
        expect(groups[1]?.value).toContain("0%");
    });
});
