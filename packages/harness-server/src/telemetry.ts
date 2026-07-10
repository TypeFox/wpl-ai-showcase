// the per-tick telemetry store (IMPL-PART-2-RESOLVED.md §2). Retains a compact
// per-tick record from SimSnapshot and computes the four diagnostic metric
// groups on demand — summary() for the full run, query() for a targeted slice.
// The AI's getTelemetrySummary / queryTelemetry tools consume this store.
//
// NO single headline scalar by design (ADR-0010).

import type { SimSnapshot } from "./sim.js";

/** Per-tick record — a compact projection of the full SimSnapshot. */
interface TickRecord {
    tick: number;
    delivered: number;
    expired: number;
    putAway: number;
    blockedEvents: number;
    totalFulfillmentLatency: number;
    robotCount: number;
    batterySum: number;
    chargingCount: number;
    deadCount: number;
    idleCount: number;
    chargerCount: number;
    chargersOccupied: number;
    orderCount: number;
    inboundCount: number;
    totalStorageItems: number;
    totalStorageCapacity: number;
}

/** Orders/service metrics. */
export interface OrdersServiceMetrics {
    readonly fulfilledPerMin: number;
    readonly expiredPerMin: number;
    readonly fulfillmentRatePct: number;
    readonly avgLatencyTicks: number;
}

/** Battery health metrics. */
export interface BatteryHealthMetrics {
    readonly avgBatteryPct: number;
    readonly chargingCount: number;
    readonly deadCount: number;
    readonly chargerUtilPct: number;
    readonly avgChargerWaitTicks: number;
}

/** Throughput/flow balance metrics. */
export interface ThroughputFlowMetrics {
    readonly putAwayRate: number;
    readonly storageOccupancyPct: number;
    readonly inboundBacklog: number;
}

/** Motion/congestion metrics. */
export interface MotionCongestionMetrics {
    readonly robotUtilPct: number;
    readonly blockedEventsPerMin: number;
    readonly avgPathLength: number;
}

/** The full summary: all four diagnostic groups together. */
export interface TelemetrySummary {
    readonly ordersService: OrdersServiceMetrics;
    readonly batteryHealth: BatteryHealthMetrics;
    readonly throughputFlow: ThroughputFlowMetrics;
    readonly motionCongestion: MotionCongestionMetrics;
}

/** The metric group keys for targeted queries. */
export type MetricGroupKey = keyof TelemetrySummary;

// a "minute" in sim time — used for per-min rate computation. At one tick per
// ~100ms (10 tps), 600 ticks ≈ 1 minute. This is a display constant; the sim
// has no wall-clock concept.
const TICKS_PER_MINUTE = 600;

/**
 * Retains per-tick telemetry records and computes the four diagnostic metric
 * groups on demand. The store is owned by the session and reset on each new
 * run.
 */
export class TelemetryStore {
    private records: TickRecord[] = [];

    /** Record a tick's snapshot into the history buffer. */
    record(snap: SimSnapshot): void {
        const robotCount = snap.robots.length;
        let batterySum = 0;
        let chargingCount = 0;
        let deadCount = 0;
        let idleCount = 0;
        for (const robot of snap.robots) {
            batterySum += robot.battery;
            if (robot.activity === "charging") {
                chargingCount += 1;
            }
            if (robot.activity === "dead") {
                deadCount += 1;
            }
            if (robot.activity === "idle") {
                idleCount += 1;
            }
        }

        // charger utilization: count how many chargers have a robot charging
        let chargersOccupied = chargingCount;
        // also count robots heading to a charger as "occupying" (reserved)
        for (const robot of snap.robots) {
            if (robot.activity === "toCharger") {
                chargersOccupied += 1;
            }
        }
        chargersOccupied = Math.min(chargersOccupied, snap.chargers.length);

        let totalStorageItems = 0;
        let totalStorageCapacity = 0;
        for (const container of snap.storage) {
            totalStorageItems += container.items.length;
            totalStorageCapacity += container.capacity;
        }

        this.records.push({
            tick: snap.tick,
            delivered: snap.delivered,
            expired: snap.expired,
            putAway: snap.putAway,
            blockedEvents: snap.blockedEvents,
            totalFulfillmentLatency: snap.totalFulfillmentLatency,
            robotCount,
            batterySum,
            chargingCount,
            deadCount,
            idleCount,
            chargerCount: snap.chargers.length,
            chargersOccupied,
            orderCount: snap.orders.length,
            inboundCount: snap.inbound.length,
            totalStorageItems,
            totalStorageCapacity,
        });
    }

    /** Number of recorded ticks. */
    tickCount(): number {
        return this.records.length;
    }

    /** Clear all recorded history (called on new run). */
    reset(): void {
        this.records = [];
    }

    /** Compute the full four-group summary over all recorded history. */
    summary(): TelemetrySummary {
        return this.computeMetrics(this.records);
    }

    /**
     * Query a single metric group, optionally over a tick range.
     *
     * @param group the metric group to query
     * @param range optional tick range filter
     */
    query<K extends MetricGroupKey>(
        group: K,
        range?: { fromTick?: number; toTick?: number },
    ): TelemetrySummary[K] {
        let slice = this.records;
        if (range !== undefined) {
            slice = this.records.filter((r) => {
                if (range.fromTick !== undefined && r.tick < range.fromTick) {
                    return false;
                }
                if (range.toTick !== undefined && r.tick > range.toTick) {
                    return false;
                }
                return true;
            });
        }
        return this.computeMetrics(slice)[group];
    }

    private computeMetrics(records: TickRecord[]): TelemetrySummary {
        if (records.length === 0) {
            return {
                ordersService: {
                    fulfilledPerMin: 0,
                    expiredPerMin: 0,
                    fulfillmentRatePct: 0,
                    avgLatencyTicks: 0,
                },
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

        const first = records[0]!;
        const last = records[records.length - 1]!;
        const ticks = records.length;
        const minutesFraction = ticks / TICKS_PER_MINUTE;
        const perMin = (count: number) =>
            minutesFraction > 0 ? count / minutesFraction : 0;

        // deltas over the window
        const deliveredDelta = last.delivered - first.delivered;
        const expiredDelta = last.expired - first.expired;
        const putAwayDelta = last.putAway - first.putAway;
        const blockedDelta = last.blockedEvents - first.blockedEvents;

        // orders/service
        const totalProcessed = deliveredDelta + expiredDelta;
        const fulfillmentRatePct =
            totalProcessed > 0 ? (deliveredDelta / totalProcessed) * 100 : 100;
        const avgLatencyTicks =
            deliveredDelta > 0
                ? (last.totalFulfillmentLatency -
                      first.totalFulfillmentLatency) /
                  deliveredDelta
                : 0;

        // battery health — averaged over all recorded ticks
        let batteryPctSum = 0;
        let chargerUtilSum = 0;
        let chargerWaitSum = 0;
        for (const rec of records) {
            if (rec.robotCount > 0) {
                batteryPctSum += rec.batterySum / rec.robotCount;
            }
            if (rec.chargerCount > 0) {
                chargerUtilSum += rec.chargersOccupied / rec.chargerCount;
            }
            chargerWaitSum += rec.chargingCount;
        }
        const avgBatteryPct = batteryPctSum / ticks;
        const chargerUtilPct = (chargerUtilSum / ticks) * 100;
        // avg charger wait: approximate as avg ticks spent charging per tick
        const avgChargerWaitTicks = chargerWaitSum / ticks;

        // throughput/flow — use latest-tick values for instantaneous metrics
        const putAwayRate = perMin(putAwayDelta);
        const storageOccupancyPct =
            last.totalStorageCapacity > 0
                ? (last.totalStorageItems / last.totalStorageCapacity) * 100
                : 0;

        // motion/congestion — averaged over the window
        let utilSum = 0;
        for (const rec of records) {
            const alive = rec.robotCount - rec.deadCount;
            if (alive > 0) {
                utilSum += (alive - rec.idleCount) / alive;
            }
        }
        const robotUtilPct = (utilSum / ticks) * 100;
        const blockedEventsPerMin = perMin(blockedDelta);
        // avg path length is not directly available from snapshots; approximate
        // as 0 for now (would need per-robot path tracking to compute exactly).
        const avgPathLength = 0;

        return {
            ordersService: {
                fulfilledPerMin: perMin(deliveredDelta),
                expiredPerMin: perMin(expiredDelta),
                fulfillmentRatePct,
                avgLatencyTicks,
            },
            batteryHealth: {
                avgBatteryPct,
                chargingCount: last.chargingCount,
                deadCount: last.deadCount,
                chargerUtilPct,
                avgChargerWaitTicks,
            },
            throughputFlow: {
                putAwayRate,
                storageOccupancyPct,
                inboundBacklog: last.inboundCount,
            },
            motionCongestion: {
                robotUtilPct,
                blockedEventsPerMin,
                avgPathLength,
            },
        };
    }
}
