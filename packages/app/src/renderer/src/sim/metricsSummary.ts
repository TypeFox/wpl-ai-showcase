// pure derivations for the top-right metrics overlay. The full telemetry store
// and the four fully-populated diagnostic groups land with the telemetry slice
// (warehouse-robotics-sim-4yx); this module surfaces the Sim 2b signals the
// renderer already receives — battery health and put-away/inbound counts — as a
// small, deterministic digest so the overlay shows something real. There is NO
// single headline scalar by design (ADR-0010): the values are grouped, never
// collapsed into one score.

import type { HarnessState } from "wpl-harness-server/protocol";

/** One diagnostic group as shown in the overlay: a title and a value string. */
export interface MetricGroupSummary {
    readonly title: string;
    readonly value: string;
}

/**
 * Derive the overlay's diagnostic groups from a harness snapshot. Values the
 * Sim 2b state exposes (battery health, put-away throughput, backlogs) are
 * filled in; groups whose inputs arrive with the telemetry slice show an em
 * dash so the four-group layout stays stable and honest about what is live.
 *
 * @param state the latest harness snapshot, or undefined before the first tick
 * @returns the four diagnostic groups, in fixed order
 */
export function summarizeMetrics(
    state: HarnessState | undefined,
): readonly MetricGroupSummary[] {
    if (state === undefined) {
        return [
            { title: "Orders / service", value: "—" },
            { title: "Battery health", value: "—" },
            { title: "Throughput / flow", value: "—" },
            { title: "Motion / congestion", value: "—" },
        ];
    }

    const robotCount = state.robots.length;
    let batterySum = 0;
    let charging = 0;
    let dead = 0;
    for (const robot of state.robots) {
        batterySum += robot.battery;
        if (robot.activity === "charging") {
            charging += 1;
        }
        if (robot.activity === "dead") {
            dead += 1;
        }
    }
    const avgBattery = robotCount > 0 ? Math.round(batterySum / robotCount) : 0;

    return [
        {
            title: "Orders / service",
            value: `${state.delivered} done · ${state.orders.length} open`,
        },
        {
            title: "Battery health",
            value: `${avgBattery}% avg · ${charging} chg · ${dead} dead`,
        },
        {
            title: "Throughput / flow",
            value: `${state.putAway} stored · ${state.inbound.length} inbound`,
        },
        // motion/congestion needs the telemetry store's per-tick history (4yx).
        { title: "Motion / congestion", value: "—" },
    ];
}
