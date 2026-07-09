import { describe, expect, test } from "vitest";
import type { HarnessState } from "wpl-harness-server/protocol";
import { summarizeMetrics } from "../src/renderer/src/sim/metricsSummary";

const state = (over: Partial<HarnessState>): HarnessState => ({
    status: "running",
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

    test("surfaces put-away throughput and inbound backlog", () => {
        const groups = summarizeMetrics(
            state({
                putAway: 7,
                inbound: [
                    { id: 0, color: "red", claimed: false },
                    { id: 1, color: "blue", claimed: false },
                ],
            }),
        );
        const flow = groups[2];
        expect(flow?.value).toContain("7 stored");
        expect(flow?.value).toContain("2 inbound");
    });

    test("surfaces delivered orders and open backlog", () => {
        const groups = summarizeMetrics(
            state({
                delivered: 5,
                orders: [{ id: 0, color: "red", claimed: false }],
            }),
        );
        const orders = groups[0];
        expect(orders?.value).toContain("5 done");
        expect(orders?.value).toContain("1 open");
    });

    test("handles an empty fleet without dividing by zero", () => {
        const groups = summarizeMetrics(state({ robots: [] }));
        expect(groups[1]?.value).toContain("0%");
    });
});
