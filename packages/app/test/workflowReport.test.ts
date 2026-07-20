import { describe, expect, test } from "vitest";
import type {
    WireTelemetrySummary,
    WireWorkflowResult,
} from "wpl-harness-server/protocol";
import { reportRows } from "../src/renderer/src/shell/workflowReport";

// a telemetry summary whose order-service group carries the given headline
// values; the other groups are filler (unused by reportRows).
function summary(orders: {
    fulfilledPerMin: number;
    expiredPerMin: number;
    fulfillmentRatePct: number;
    avgLatencyTicks: number;
}): WireTelemetrySummary {
    return {
        ordersService: orders,
        batteryHealth: {
            avgBatteryPct: 0,
            chargingCount: 0,
            deadCount: 0,
            chargerUtilPct: 0,
            avgChargerWaitTicks: 0,
        },
        throughputFlow: {
            putAwayRate: 0,
            storageOccupancyPct: 0,
            inboundBacklog: 0,
        },
        motionCongestion: {
            robotUtilPct: 0,
            blockedEventsPerMin: 0,
            avgPathLength: 0,
        },
    };
}

function result(
    before: WireTelemetrySummary | null,
    after: WireTelemetrySummary | null,
): WireWorkflowResult {
    return {
        request: "improve delivery",
        before,
        after,
        horizonTicks: 100,
        plan: {
            finalText: "",
            toolCalls: [],
            tries: 0,
            diagnosticsCleared: true,
            remainingDiagnostics: [],
        },
        applied: true,
        reportText: "narrative",
    };
}

describe("reportRows (before/after findings)", () => {
    test("pairs before and after order-service metrics", () => {
        const rows = reportRows(
            result(
                summary({
                    fulfilledPerMin: 10,
                    expiredPerMin: 4,
                    fulfillmentRatePct: 71.5,
                    avgLatencyTicks: 42,
                }),
                summary({
                    fulfilledPerMin: 14,
                    expiredPerMin: 1,
                    fulfillmentRatePct: 93.2,
                    avgLatencyTicks: 31,
                }),
            ),
        );
        expect(rows).toEqual([
            { label: "Fulfilled / min", before: "10", after: "14" },
            { label: "Expired / min", before: "4", after: "1" },
            {
                label: "Fulfillment rate %",
                before: "71.5",
                after: "93.2",
            },
            { label: "Avg latency (ticks)", before: "42", after: "31" },
        ]);
    });

    test("renders an em dash when the before observation is missing", () => {
        const rows = reportRows(
            result(
                null,
                summary({
                    fulfilledPerMin: 14,
                    expiredPerMin: 1,
                    fulfillmentRatePct: 93,
                    avgLatencyTicks: 31,
                }),
            ),
        );
        expect(rows.map((r) => r.before)).toEqual(["—", "—", "—", "—"]);
        expect(rows[0].after).toBe("14");
    });

    test("renders an em dash when the apply was blocked (no after)", () => {
        const rows = reportRows(
            result(
                summary({
                    fulfilledPerMin: 10,
                    expiredPerMin: 4,
                    fulfillmentRatePct: 71,
                    avgLatencyTicks: 42,
                }),
                null,
            ),
        );
        expect(rows.map((r) => r.after)).toEqual(["—", "—", "—", "—"]);
        expect(rows[0].before).toBe("10");
    });
});
