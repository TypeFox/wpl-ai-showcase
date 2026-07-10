// pure derivations for the top-right metrics overlay. All four diagnostic
// groups are fully populated from the harness state (Sim 2c-1). There is NO
// single headline scalar by design (ADR-0010): the values are grouped, never
// collapsed into one score.

import type { HarnessState } from "wpl-harness-server/protocol";

/** One diagnostic group as shown in the overlay: a title and a value string. */
export interface MetricGroupSummary {
    readonly title: string;
    readonly value: string;
}

// sim ticks per "minute" for rate display (10 tps * 60s = 600 ticks).
const TICKS_PER_MINUTE = 600;

/**
 * Derive the overlay's diagnostic groups from a harness snapshot. All four
 * groups are fully populated from the live state.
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
    let idle = 0;
    for (const robot of state.robots) {
        batterySum += robot.battery;
        if (robot.activity === "charging") {
            charging += 1;
        }
        if (robot.activity === "dead") {
            dead += 1;
        }
        if (robot.activity === "idle") {
            idle += 1;
        }
    }
    const avgBattery = robotCount > 0 ? Math.round(batterySum / robotCount) : 0;

    // orders/service: rates computed from cumulative counters over elapsed ticks
    const tick = state.tick || 1;
    const minutesFraction = tick / TICKS_PER_MINUTE;
    const fulfilledPerMin =
        minutesFraction > 0 ? state.delivered / minutesFraction : 0;
    const expiredPerMin =
        minutesFraction > 0 ? state.expired / minutesFraction : 0;
    const totalProcessed = state.delivered + state.expired;
    const fulfillmentPct =
        totalProcessed > 0
            ? Math.round((state.delivered / totalProcessed) * 100)
            : 100;
    const avgLatency =
        state.delivered > 0
            ? Math.round(state.totalFulfillmentLatency / state.delivered)
            : 0;

    // throughput/flow
    let totalItems = 0;
    let totalCapacity = 0;
    for (const container of state.storage) {
        totalItems += container.items.length;
        totalCapacity += container.capacity;
    }
    const occupancyPct =
        totalCapacity > 0 ? Math.round((totalItems / totalCapacity) * 100) : 0;

    // motion/congestion
    const alive = robotCount - dead;
    const utilPct = alive > 0 ? Math.round(((alive - idle) / alive) * 100) : 0;
    const blockedPerMin =
        minutesFraction > 0 ? state.blockedEvents / minutesFraction : 0;

    return [
        {
            title: "Orders / service",
            value: `${fmtRate(fulfilledPerMin)}/m done · ${fmtRate(expiredPerMin)}/m exp · ${fulfillmentPct}% · ${avgLatency}t avg`,
        },
        {
            title: "Battery health",
            value: `${avgBattery}% avg · ${charging} chg · ${dead} dead`,
        },
        {
            title: "Throughput / flow",
            value: `${state.putAway} stored · ${occupancyPct}% full · ${state.inbound.length} inbound`,
        },
        {
            title: "Motion / congestion",
            value: `${utilPct}% util · ${fmtRate(blockedPerMin)}/m blk`,
        },
    ];
}

function fmtRate(rate: number): string {
    return rate < 10 ? rate.toFixed(1) : Math.round(rate).toString();
}
