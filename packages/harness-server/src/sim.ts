// the quantized-grid tick engine (ADR-0007, ADR-0008, ADR-0009). This is the
// pure, transport-free core of the sim: a discrete MxM grid on which N
// robots take exactly one action per tick. Robots evaluate SEQUENTIALLY in
// index order 0->7 and each action COMMITS before the next robot evaluates, so
// there are no claim races or move conflicts and the whole sim is deterministic
// given a seed (ADR-0008/0011). No DOM, no electron, no `ws` — the session wraps
// this in a timer and the renderer interpolates over the discrete snapshots.
//
// Sim 2a added the first real warehouse flow (fulfillment) plus the pathing that
// makes spatial layout matter (IMPL-PART-2-RESOLVED.md §2):
//   - a fixed input slot at the TOP and a fixed dropoff zone at the BOTTOM,
//     with storage containers between them so trip geometry is deterministic;
//   - snapshot A* pathing where other robots are impassable moving obstacles
//     (ADR-0009): a robot plans against currently-occupied cells, steps one
//     cell, and waits/replans when blocked (legible aisle queuing);
//   - `goTo(target)` as a high-level action hiding a cached per-robot path,
//     auto-invalidated on block AND after `recomputePathAfterTicks` ticks;
//   - a built-in (no DSL yet) fulfillment behavior: claim an order, path to the
//     storing container, pick up, path to the dropoff, deliver.
//
// Sim 2b adds the battery economy and the second (put-away) flow so the model
// has genuine multi-objective pressure and two flows competing for the same
// robots (IMPL-PART-2-RESOLVED.md §2):
//   - batteries drain per tick; charging consumes tick-time; only CHARGER_COUNT
//     chargers for ROBOT_COUNT robots (real scarcity — charge too eagerly and
//     throughput starves, too lazily and robots die mid-route);
//   - low-battery robots seek a free charger, charge, and return to work;
//   - a robot whose battery is exhausted becomes DEAD: a permanent obstacle that
//     drops the item it carried and never moves again (lost capacity);
//   - the put-away flow: colored items arrive at the fixed top input slot; an
//     idle robot retrieves an inbound item and stores it in a finite-capacity
//     container. Both flows contend for the same pool of robots — the built-in
//     behavior prioritizes survival, then fulfillment, then put-away.
// Behavior is still hardcoded here; the slice proves the economy and contention,
// not policy.

import type { IrPolicy } from "wpl-language";
import {
    Maybe,
    type PolicyDecision,
    runPolicy,
    type RobotContext,
    type WplHandle,
    type WplMaybe,
    type WplValue,
} from "./interpreter.js";
import type { RobotActivity } from "./protocol.js";

/** The target robot count for the demo (ADR-0008: 8 robots, index order 0->7). */
export const ROBOT_COUNT = 8;

/**
 * Default grid edge length. The demo runs an NxN quantized grid (ADR-0007) —
 * coarser than the earlier 256x256 and plenty for the demo. All layout math
 * (I/O zones, storage band, dropoff span) is derived from the grid dimensions,
 * so this is the single knob to change the granularity; the renderer follows
 * automatically from the snapshot's grid dims.
 */
export const DEFAULT_GRID_SIZE = 32;

/**
 * Default path-cache freshness knob (ADR-0009). A robot's cached path is
 * recomputed after this many ticks even without a block, exposing the
 * freshness/cost tradeoff the AI will later tune from telemetry.
 */
const DEFAULT_RECOMPUTE_PATH_AFTER_TICKS = 8;

/**
 * The number of chargers on the grid. Deliberately fewer than {@link ROBOT_COUNT}
 * so charging is a scarce, contended resource (IMPL-PART-2-RESOLVED.md §2):
 * charge too eagerly and throughput starves; too lazily and robots die.
 */
export const CHARGER_COUNT = 3;

/** Full battery level; robots start fully charged. */
const MAX_BATTERY = 100;

/** Default battery units drained per tick while a robot is not charging. */
const DEFAULT_BATTERY_DRAIN_PER_TICK = 0.2;

/** Battery units restored per tick while a robot sits on a charger. */
const DEFAULT_CHARGE_PER_TICK = 5;

/** Default finite capacity of each storage container (put-away is bounded). */
export const DEFAULT_STORAGE_CAPACITY = 1;

/**
 * Default TTL (in ticks) for newly created orders. Delivered before TTL =
 * scored; expired = penalty. A generous default so the built-in hardcoded
 * behavior has room to fulfill; presenters dial this down to manufacture
 * pressure.
 */
const DEFAULT_ORDER_TTL_TICKS = 200;

/** Default per-color order value — uniform to start; tunable later. */
const DEFAULT_ORDER_VALUE = 1;

/**
 * Default number of incoming orders (IMPL-PART-2-RESOLVED.md §2 dial). This is
 * both the size of the initial pending-order queue and the cap on concurrent
 * pending orders — dialing it up manufactures fulfillment pressure.
 */
export const DEFAULT_ORDER_COUNT = 12;

/**
 * Default number of storage containers laid out (IMPL-PART-2-RESOLVED.md §2
 * dial). The full middle band is laid out first, then trimmed to this many
 * containers so fewer, more-contended containers can be dialed in.
 */
const DEFAULT_STORAGE_CONTAINER_COUNT = 24;

/**
 * Default robot carry capacity (IMPL-PART-2-RESOLVED.md §2 dial). The built-in
 * behavior carries one item per trip, so a capacity of 1 is the natural floor;
 * the dial is exposed so presenters can widen it once multi-item trips exist.
 */
const DEFAULT_CARRY_CAPACITY = 1;

/** The closed palette of item/order colors used by the fulfillment flow. */
const ITEM_COLORS = ["red", "green", "blue", "yellow"] as const;

/** A single item color drawn from the closed {@link ITEM_COLORS} palette. */
export type ItemColor = (typeof ITEM_COLORS)[number];

/** Grid dimensions in cells. */
export interface GridDims {
    readonly width: number;
    readonly height: number;
}

/** A grid cell coordinate. */
export interface Cell {
    readonly x: number;
    readonly y: number;
}

/** A single robot's discrete state at a tick boundary. */
interface RobotState {
    /** Stable identity, equal to the robot's evaluation index (0->N-1). */
    readonly id: number;
    /** Cell column, 0 <= x < grid.width. */
    readonly x: number;
    /** Cell row, 0 <= y < grid.height. */
    readonly y: number;
    /** What the robot is doing this tick. */
    readonly activity: RobotActivity;
    /** The color of the item the robot is carrying, if any. */
    readonly carrying?: ItemColor;
    /** Battery charge in [0, {@link MAX_BATTERY}]; 0 means dead. */
    readonly battery: number;
    /**
     * A human-readable label for the policy rule that owned this robot's most
     * recent tick, for the debug overlay (e.g. `rule "charge when low"`,
     * `default`). Absent before the robot has evaluated (no strategy yet, or
     * dead on arrival).
     */
    readonly currentRule?: string;
}

/** A storage container placed on the grid, holding a finite list of items. */
interface StorageState {
    readonly id: number;
    readonly x: number;
    readonly y: number;
    /** The colors of the items currently stored here. */
    readonly items: readonly ItemColor[];
    /** The finite capacity of this container (put-away is bounded). */
    readonly capacity: number;
}

/** A charger cell; robots occupy it to recharge (scarce, contended). */
interface ChargerState {
    readonly id: number;
    readonly x: number;
    readonly y: number;
}

/** An inbound item waiting at the input slot to be put away. */
interface InboundState {
    readonly id: number;
    readonly color: ItemColor;
    /** True once a robot has claimed this inbound item for put-away. */
    readonly claimed: boolean;
}

/** A pending fulfillment order requesting an item of a given color. */
interface OrderState {
    readonly id: number;
    readonly color: ItemColor;
    /** True once a robot has claimed this order (index-priority; no races). */
    readonly claimed: boolean;
    /** Ticks remaining before this order expires. */
    readonly ttlRemaining: number;
    /** Point value for fulfilling this order (uniform to start; tunable later). */
    readonly value: number;
}

/** An immutable snapshot of the discrete sim at a tick boundary. */
export interface SimSnapshot {
    readonly tick: number;
    readonly grid: GridDims;
    readonly robots: readonly RobotState[];
    /** The fixed input/pickup slot at the top of the grid. */
    readonly inputSlot: Cell;
    /** The fixed output/dropoff zone at the bottom of the grid. */
    readonly dropoff: readonly Cell[];
    /** Storage containers (impassable cells) placed between input and dropoff. */
    readonly storage: readonly StorageState[];
    /** Orders still waiting to be fulfilled. */
    readonly orders: readonly OrderState[];
    /** Charger cells (scarce: fewer than the robot count). */
    readonly chargers: readonly ChargerState[];
    /** Inbound items waiting at the input slot for put-away. */
    readonly inbound: readonly InboundState[];
    /** Cumulative count of orders delivered so far this run. */
    readonly delivered: number;
    /** Cumulative count of inbound items stored (put-away) so far this run. */
    readonly putAway: number;
    /** Cumulative count of orders that expired (TTL elapsed before delivery). */
    readonly expired: number;
    /** Cumulative count of blocked-path events (robot waited due to obstacle). */
    readonly blockedEvents: number;
    /** Sum of fulfillment latencies (ticks from order creation to delivery). */
    readonly totalFulfillmentLatency: number;
}

/**
 * The scenario dials actually in effect for a run — the presenter-tunable
 * parameters from IMPL-PART-2-RESOLVED.md §2 after defaults and floors were
 * applied. Reported by {@link GridSim.scenarioConfig} so the UI can display the
 * configuration a run is really using (distinct from the requested options,
 * which may omit fields).
 */
export interface EffectiveScenario {
    readonly robotCount: number;
    readonly chargerCount: number;
    readonly batteryDrainPerTick: number;
    /** Battery units restored per charging tick (the recharge-rate dial). */
    readonly chargePerTick: number;
    readonly storageCapacity: number;
    readonly orderTtlTicks: number;
    readonly orderCount: number;
    readonly storageContainerCount: number;
    readonly carryCapacity: number;
    readonly recomputePathAfterTicks: number;
}

/** Construction options for {@link GridSim}. */
export interface GridSimOptions {
    readonly width?: number;
    readonly height?: number;
    readonly robotCount?: number;
    /** Seed for the deterministic PRNG driving item/order generation. */
    readonly seed?: number;
    /** Path-cache freshness knob (ADR-0009); defaults to 8. */
    readonly recomputePathAfterTicks?: number;
    /** Number of chargers; defaults to {@link CHARGER_COUNT}. */
    readonly chargerCount?: number;
    /** Battery units drained per tick; defaults to {@link DEFAULT_BATTERY_DRAIN_PER_TICK}. */
    readonly batteryDrainPerTick?: number;
    /** Battery units restored per charging tick; defaults to {@link DEFAULT_CHARGE_PER_TICK}. */
    readonly chargePerTick?: number;
    /** Finite per-container capacity; defaults to {@link DEFAULT_STORAGE_CAPACITY}. */
    readonly storageCapacity?: number;
    /** TTL in ticks for new orders; defaults to {@link DEFAULT_ORDER_TTL_TICKS}. */
    readonly orderTtlTicks?: number;
    /**
     * Number of incoming orders — both the initial queue size and the concurrent
     * cap; defaults to {@link DEFAULT_ORDER_COUNT}.
     */
    readonly orderCount?: number;
    /**
     * Maximum number of storage containers to lay out; defaults to
     * {@link DEFAULT_STORAGE_CONTAINER_COUNT}.
     */
    readonly storageContainerCount?: number;
    /** Robot carry capacity; defaults to {@link DEFAULT_CARRY_CAPACITY}. */
    readonly carryCapacity?: number;
}

/** A storage container with mutable stock, tracked internally. */
interface Container {
    id: number;
    x: number;
    y: number;
    items: ItemColor[];
    capacity: number;
    /**
     * Robot ids that have reserved a slot here via `reserveStorageSlot()` but not
     * yet dropped their item off. Reserved capacity counts against room exactly
     * like stored items, so two robots never commit to the last free slot — the
     * put-away analogue of a charger's `occupiedBy`.
     */
    reservedBy: number[];
}

/** A pending order, tracked internally. */
interface Order {
    id: number;
    color: ItemColor;
    claimedBy: number | undefined;
    /** The tick on which this order was created. */
    createdAtTick: number;
    /** Ticks remaining before this order expires. */
    ttlRemaining: number;
    /** Point value for fulfilling this order. */
    value: number;
}

/** A charger cell, tracked internally with its current occupant (if any). */
interface Charger {
    id: number;
    x: number;
    y: number;
    /** The id of the robot currently charging here, or undefined if free. */
    occupiedBy: number | undefined;
}

/** An inbound item awaiting put-away, tracked internally. */
interface Inbound {
    id: number;
    color: ItemColor;
    claimedBy: number | undefined;
}

/**
 * A robot with its mutable fulfillment state plus the hidden per-robot path
 * cache that `goTo` maintains across ticks (ADR-0009). The cached path and its
 * age are real state that survives between ticks.
 */
interface Robot {
    id: number;
    x: number;
    y: number;
    /** The distinct spawn cell this robot began the run at; its `park()` home. */
    readonly home: Cell;
    activity: RobotActivity;
    carrying: ItemColor | undefined;
    /** Battery charge in [0, MAX_BATTERY]; drains per tick, 0 means dead. */
    battery: number;
    /** The order this robot is currently working, if any (fulfillment). */
    orderId: number | undefined;
    /** The inbound item this robot is putting away, if any (put-away). */
    inboundId: number | undefined;
    /** The charger this robot is heading to or occupying, if any. */
    chargerId: number | undefined;
    /**
     * The container this robot has reserved a storage slot in via
     * `reserveStorageSlot()`, held stably across the whole approach until it
     * stores (or the reservation is released). The put-away analogue of
     * `chargerId`.
     */
    storageId: number | undefined;
    /** The current navigation goal cell, if the robot is moving. */
    goal: Cell | undefined;
    /** The cached path (excluding the current cell), consumed one cell per tick. */
    path: Cell[];
    /** Age in ticks of the cached path, for `recomputePathAfterTicks`. */
    pathAge: number;
    /**
     * A human-readable label for the policy rule that owned this robot's most
     * recent tick (debug overlay). Set each tick a living robot evaluates a
     * strategy; left undefined until then.
     */
    currentRule: string | undefined;
}

/**
 * A tiny deterministic PRNG (mulberry32). Drives reproducible item colors and
 * order arrivals; the fuller seeded input stream (ADR-0011) lands with the
 * order-arrival/battery slices.
 *
 * @param seed the 32-bit seed
 * @returns a function returning the next float in [0, 1)
 */
function mulberry32(seed: number): () => number {
    let a = seed >>> 0;
    return () => {
        a |= 0;
        a = (a + 0x6d2b79f5) | 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

/**
 * The discrete grid simulation. Owns the fixed I/O topology, storage stock,
 * pending orders, and robot positions, and drives robots under a hardcoded
 * fulfillment behavior. Callers advance the model with {@link step} and read
 * immutable frames with {@link snapshot}.
 */
export class GridSim {
    private readonly grid: GridDims;
    private readonly robots: Robot[];
    private readonly containers: Container[];
    private readonly orders: Order[];
    private readonly chargers: Charger[];
    private readonly inbound: Inbound[];
    private readonly rng: () => number;
    private readonly recomputePathAfterTicks: number;
    private readonly batteryDrainPerTick: number;
    private readonly chargePerTick: number;
    private readonly storageCapacity: number;
    private readonly orderTtlTicks: number;
    private readonly orderCount: number;
    private readonly storageContainerCount: number;
    private readonly carryCapacity: number;
    private tickCount = 0;
    private delivered = 0;
    private putAway = 0;
    private expired = 0;
    private blockedEvents = 0;
    private totalFulfillmentLatency = 0;
    private nextOrderId = 0;
    private nextInboundId = 0;

    private readonly inputSlot: Cell;
    private readonly dropoff: Cell[];
    /** Cells that are permanently impassable (storage containers). */
    private readonly blocked: Set<string>;

    /**
     * The live compiled strategy the per-robot decision loop tree-walks each tick
     * (ADR-0024). Swapped atomically by {@link setStrategy} on a successful apply;
     * the last-good strategy stays live if an apply fails upstream. Held as a
     * cached tree so the tick loop pays no compile cost.
     */
    private strategy: IrPolicy | undefined;

    constructor(options: GridSimOptions = {}) {
        const width = options.width ?? DEFAULT_GRID_SIZE;
        const height = options.height ?? DEFAULT_GRID_SIZE;
        const robotCount = options.robotCount ?? ROBOT_COUNT;
        const chargerCount = options.chargerCount ?? CHARGER_COUNT;
        this.grid = { width, height };
        this.rng = mulberry32(options.seed ?? 1);
        this.recomputePathAfterTicks =
            options.recomputePathAfterTicks ??
            DEFAULT_RECOMPUTE_PATH_AFTER_TICKS;
        this.batteryDrainPerTick =
            options.batteryDrainPerTick ?? DEFAULT_BATTERY_DRAIN_PER_TICK;
        this.chargePerTick = options.chargePerTick ?? DEFAULT_CHARGE_PER_TICK;
        this.storageCapacity =
            options.storageCapacity ?? DEFAULT_STORAGE_CAPACITY;
        this.orderTtlTicks = options.orderTtlTicks ?? DEFAULT_ORDER_TTL_TICKS;
        this.orderCount = Math.max(
            1,
            options.orderCount ?? DEFAULT_ORDER_COUNT,
        );
        this.storageContainerCount = Math.max(
            1,
            options.storageContainerCount ?? DEFAULT_STORAGE_CONTAINER_COUNT,
        );
        this.carryCapacity = Math.max(
            1,
            options.carryCapacity ?? DEFAULT_CARRY_CAPACITY,
        );

        // fixed I/O topology: input slot near the top-center, dropoff zone a
        // short band near the bottom-center. Storage sits in the middle so the
        // trip geometry (pickup near a container -> dropoff at the bottom) is
        // deterministic and storage placement carries real distance meaning.
        const cx = Math.floor(width / 2);
        this.inputSlot = { x: cx, y: 0 };

        const dropoffY = height - 1;
        this.dropoff = [];
        const dropoffSpan = Math.max(1, Math.min(4, Math.floor(width / 6)));
        for (let i = 0; i < dropoffSpan; i += 1) {
            this.dropoff.push({
                x: cx - Math.floor(dropoffSpan / 2) + i,
                y: dropoffY,
            });
        }

        // storage containers laid out in a middle band, leaving aisle columns
        // between them so robots can path around and queue in the aisles.
        this.containers = [];
        this.blocked = new Set<string>();
        this.layoutStorage(width, height);

        // scarce chargers in the bottom-left corner band (a fixed, contended
        // resource; deliberately fewer than the robot count).
        this.chargers = [];
        this.layoutChargers(chargerCount, width, height);

        // the warehouse starts cold: no stock, no orders, no inbound. Stock
        // accrues as the put-away flow delivers inbound items, orders arrive over
        // ticks (see maybeSpawnOrders), and inbound items appear at the input slot
        // (see maybeSpawnInbound) — all from the deterministic PRNG.
        this.seedStock();
        this.orders = [];
        this.inbound = [];

        // start robots just above the dropoff zone in distinct free cells,
        // fully charged.
        this.robots = [];
        const occupied = new Set<string>();
        for (let i = 0; i < robotCount; i += 1) {
            const start = this.pickStartCell(occupied);
            occupied.add(cellKey(start.x, start.y));
            this.robots.push({
                id: i,
                x: start.x,
                y: start.y,
                home: { x: start.x, y: start.y },
                activity: "idle",
                carrying: undefined,
                battery: MAX_BATTERY,
                orderId: undefined,
                inboundId: undefined,
                chargerId: undefined,
                storageId: undefined,
                goal: undefined,
                path: [],
                pathAge: 0,
                currentRule: undefined,
            });
        }
    }

    /**
     * @returns the effective scenario dials this sim was constructed with, after
     * defaults and floors were applied. The session echoes this back so the
     * presenter UI can show the configuration a run is actually using.
     */
    scenarioConfig(): EffectiveScenario {
        return {
            robotCount: this.robots.length,
            chargerCount: this.chargers.length,
            batteryDrainPerTick: this.batteryDrainPerTick,
            chargePerTick: this.chargePerTick,
            storageCapacity: this.storageCapacity,
            orderTtlTicks: this.orderTtlTicks,
            orderCount: this.orderCount,
            storageContainerCount: this.containers.length,
            carryCapacity: this.carryCapacity,
            recomputePathAfterTicks: this.recomputePathAfterTicks,
        };
    }

    /**
     * Swap the live strategy the per-robot loop executes (ADR-0024). The caller
     * has already parsed, type-checked, and compiled the policy; this only
     * installs the cached tree, so the swap is atomic and cheap. Passing
     * `undefined` clears the strategy, leaving robots idle each tick.
     *
     * @param strategy the compiled strategy artifact, or undefined to clear it
     */
    setStrategy(strategy: IrPolicy | undefined): void {
        this.strategy = strategy;
    }

    /** @returns an immutable snapshot of the current discrete state. */
    snapshot(): SimSnapshot {
        return {
            tick: this.tickCount,
            grid: this.grid,
            robots: this.robots.map((r) => ({
                id: r.id,
                x: r.x,
                y: r.y,
                activity: r.activity,
                battery: r.battery,
                ...(r.carrying === undefined ? {} : { carrying: r.carrying }),
                ...(r.currentRule === undefined
                    ? {}
                    : { currentRule: r.currentRule }),
            })),
            inputSlot: this.inputSlot,
            dropoff: this.dropoff.map((c) => ({ x: c.x, y: c.y })),
            storage: this.containers.map((c) => ({
                id: c.id,
                x: c.x,
                y: c.y,
                items: [...c.items],
                capacity: c.capacity,
            })),
            orders: this.orders.map((o) => ({
                id: o.id,
                color: o.color,
                claimed: o.claimedBy !== undefined,
                ttlRemaining: o.ttlRemaining,
                value: o.value,
            })),
            chargers: this.chargers.map((c) => ({
                id: c.id,
                x: c.x,
                y: c.y,
            })),
            inbound: this.inbound.map((i) => ({
                id: i.id,
                color: i.color,
                claimed: i.claimedBy !== undefined,
            })),
            delivered: this.delivered,
            putAway: this.putAway,
            expired: this.expired,
            blockedEvents: this.blockedEvents,
            totalFulfillmentLatency: this.totalFulfillmentLatency,
        };
    }

    /**
     * Advance the model by one tick. Robots evaluate sequentially in index
     * order 0->N-1; each action commits before the next robot evaluates
     * (ADR-0008), so occupancy checks always see already-committed positions.
     *
     * @returns the snapshot after the tick
     */
    step(): SimSnapshot {
        // top the input slot up with inbound items for the put-away flow before
        // robots evaluate, so a robot can claim work this same tick.
        this.maybeSpawnInbound();
        this.maybeSpawnOrders();
        for (const robot of this.robots) {
            this.stepRobot(robot);
        }
        this.expireOrders();
        this.tickCount += 1;
        return this.snapshot();
    }

    /**
     * Run one robot's decision for a tick by tree-walking the live strategy
     * (ADR-0024). The hardcoded priority ladder is gone: which action a robot
     * takes — seek a charger, fulfil an order, put an item away, or do nothing —
     * is decided entirely by the compiled policy via {@link RobotContext}. Only
     * the sim *primitives* remain here: dead robots never act; battery drains
     * every tick a living robot evaluates and exhaustion kills it in place; with
     * no strategy installed a robot simply holds position.
     *
     * Battery is drained BEFORE the policy runs so a robot cannot act on the tick
     * it dies, matching the old ordering where drain preceded work.
     *
     * @param robot the robot to advance
     */
    private stepRobot(robot: Robot): void {
        // dead robots never act again; they are pure obstacles (lost capacity).
        if (robot.activity === "dead") {
            return;
        }

        // every evaluated tick costs battery; exhaustion kills the robot in place
        // before it can act (a survival primitive, not a policy decision).
        robot.battery = Math.max(0, robot.battery - this.batteryDrainPerTick);
        if (robot.battery <= 0) {
            this.die(robot);
            return;
        }

        // no strategy installed: hold position this tick.
        if (this.strategy === undefined) {
            return;
        }

        // the policy decides this robot's single action for the tick; record
        // which rule owned it for the debug overlay.
        const decision = runPolicy(this.strategy, this.contextFor(robot));
        robot.currentRule = describeDecision(decision);
    }

    /**
     * Build the {@link RobotContext} seam for one robot (ADR-0024): the binding of
     * every `@Library` builtin to a real sim operation. Queries read committed
     * state and return plain values or a tagged {@link WplMaybe}; actions are
     * immediate, precondition-guarded side-effects that reuse the existing
     * pathing/arrival primitives and commit at most one effect per tick. The
     * interpreter dispatches by name, so this is a single `call(fn, args)` switch.
     *
     * @param robot the robot the policy is deciding for this tick
     * @returns the context bound to that robot
     */
    private contextFor(robot: Robot): RobotContext {
        return {
            call: (
                fn: string,
                args: readonly WplValue[],
            ): WplValue | undefined => this.callBuiltin(robot, fn, args),
        };
    }

    /**
     * Dispatch one builtin call for a robot. Actions return `undefined` (a `Void`
     * result); queries return a value. Behavior mirrors the old hardcoded ladder
     * step-for-step, now selected by the policy rather than by internal priority.
     *
     * @param robot the acting robot
     * @param fn the builtin's declared name
     * @param args the evaluated arguments, in declaration order
     */
    private callBuiltin(
        robot: Robot,
        fn: string,
        args: readonly WplValue[],
    ): WplValue | undefined {
        switch (fn) {
            // ---- identity ----
            case "robotId":
                return robot.id;

            // ---- movement + location queries ----
            case "goTo":
                this.actGoTo(robot, targetArg(args[0]));
                return undefined;
            case "location":
                return targetHandle(robot.x, robot.y);
            case "distanceTo": {
                const t = targetArg(args[0]);
                return Math.abs(robot.x - t.x) + Math.abs(robot.y - t.y);
            }

            // ---- battery / charging ----
            case "currentCharge":
                return robot.battery / MAX_BATTERY;
            case "isCharging":
                return robot.activity === "charging";
            case "hasChargerReserved":
                // true across the whole charge approach (reserved + walking, or
                // connected), unlike isCharging() which flips true only once
                // refilling. Mirrors hasOrder() so a policy can keep charging
                // toward a reserved charger without re-querying nearestFreeCharger().
                return robot.chargerId !== undefined;
            case "nearestCharger":
                return this.chargerHandle(
                    this.nearestChargerCell(robot, false),
                );
            case "nearestFreeCharger":
                return this.chargerHandle(this.nearestChargerCell(robot, true));
            case "freeChargerCount":
                return this.countFreeChargers();
            case "reserveCharger":
                return this.actReserveCharger(robot);
            case "charge":
                this.actCharge(robot);
                return undefined;
            case "releaseCharger":
                this.actReleaseCharger(robot);
                return undefined;

            // ---- orders / fulfillment ----
            case "getOrder":
                return this.orderHandle(this.oldestPendingOrder());
            case "getNewestOrder":
                return this.orderHandle(this.newestPendingOrder());
            case "getStockedOrder":
                return this.orderHandle(this.stockedPendingOrder());
            case "pendingOrderCount":
                return this.countPendingOrders();
            case "claimOrder": {
                const order = this.resolveOrder(args[0]);
                if (order !== undefined) {
                    this.actClaimOrder(robot, order);
                }
                return undefined;
            }
            case "hasOrder":
                return robot.orderId !== undefined;
            case "currentOrder":
                return this.orderHandle(this.findOrder(robot.orderId));
            case "unclaimOrder":
                this.actUnclaimOrder(robot);
                return undefined;
            case "nearestItemForOrder":
                return this.itemHandle(this.nearestItemForOrder(robot));
            case "itemLocation":
                return this.itemLocation(handleArg(args[0]));
            case "isCarrying":
                return robot.carrying !== undefined;
            case "pickupItemForOrder":
                this.actPickupItemForOrder(robot);
                return undefined;
            case "nearestOutgoingDeliveryPoint":
                return this.dropoffHandle(robot);
            case "deliverTo":
                this.actDeliverTo(robot, targetArg(args[0]));
                return undefined;

            // ---- put-away ----
            case "pickupIncomingDelivery":
                this.actPickupIncomingDelivery(robot);
                return undefined;
            case "hasIncomingDelivery":
                // true when this robot already holds an inbound claim (it is
                // mid-put-away, still walking to the input slot) OR there is a
                // fresh unclaimed item AND room to store it. Including the robot's
                // own claim is essential: without it, the moment a robot reserves
                // the sole inbound item its guard would flip false, it would fall
                // through to default{park()}, and park's releaseClaims() would drop
                // the very item it just reserved — the next robot would then grab
                // it and the claim would waterfall around the fleet (the 'dancing'
                // oscillation). Mirrors how hasOrder() keeps a claimed-but-unfetched
                // order engaged across the walk-to-pickup ticks.
                return (
                    robot.inboundId !== undefined ||
                    (this.firstUnclaimedInbound() !== undefined &&
                        this.findRoom() !== undefined)
                );
            case "nearestFreeStorageSlot":
                return this.storageSlotHandle();
            case "reserveStorageSlot":
                return this.reserveStorageSlot(robot);
            case "storeTo":
                this.actStoreTo(robot, targetArg(args[0]));
                return undefined;

            // ---- idle / parking ----
            case "park":
                this.actPark(robot);
                return undefined;

            default:
                throw new Error(`Unbound builtin '${fn}' in RobotContext`);
        }
    }

    /**
     * Move one cell toward a target cell, reusing the cached path (ADR-0009).
     * Re-targets only when the goal actually changes, so calling `goTo(sameCell)`
     * every tick preserves the path cache instead of thrashing it. A no-op once
     * the robot is adjacent to (or on) the target.
     *
     * @param robot the moving robot
     * @param cell the destination cell
     * @returns true if the robot is now adjacent to / on the target
     */
    private moveToward(robot: Robot, cell: Cell): boolean {
        if (this.isAdjacentOrOn(robot, cell)) {
            return true;
        }
        if (
            robot.goal === undefined ||
            robot.goal.x !== cell.x ||
            robot.goal.y !== cell.y
        ) {
            this.setGoal(robot, cell);
        }
        this.advanceAlongPath(robot);
        return this.isAdjacentOrOn(robot, cell);
    }

    /** Action: step toward a target (pure movement, no work bookkeeping). */
    private actGoTo(robot: Robot, cell: Cell): void {
        this.moveToward(robot, cell);
    }

    /**
     * Action: park out of the way by pathing back to this robot's own home cell
     * (its distinct spawn cell). A pure movement leg like {@link actGoTo}: it
     * steps one cell per tick toward home and, once landed, clears the goal so
     * the robot sits idle there instead of loitering in the traffic bands. A
     * no-op once already home. Home cells are distinct per robot, so parked
     * robots never contend for the same resting cell.
     *
     * Parking means the robot has decided it has no work this tick, so it first
     * releases any dangling job claim (an inbound put-away item or an order it
     * had reserved but never carried). Without this, a robot that claims an
     * inbound item and then falls through to park — e.g. storage filled before it
     * arrived, flipping `hasIncomingDelivery()` false — would leak the claim
     * forever, pinning the inbound queue at its cap and starving the put-away flow
     * (and, downstream, fulfillment) until the whole fleet parks. A robot actively
     * carrying an item never parks (the carry rules fire first), so releasing here
     * only ever frees genuinely-abandoned claims.
     */
    private actPark(robot: Robot): void {
        this.releaseClaims(robot);
        robot.activity = "idle";
        if (this.moveToward(robot, robot.home)) {
            robot.goal = undefined;
            robot.path = [];
        }
    }

    // ---- bundled action primitives (policy-invoked) ----
    // Each moves toward its target and commits at most one effect on arrival;
    // the policy chains the legs across ticks (claim -> pickup -> deliver), so
    // no leg auto-routes to the next. All reuse the pathing/stock primitives.

    /**
     * Action: reserve the nearest free charger, holding it for the whole approach
     * so contending robots (chargers are scarcer than robots) never chase the
     * same cell and re-path. Idempotent: if this robot already holds a
     * reservation it keeps it and reports success. Committing to charge is a
     * survival preemption, so it drops any order/inbound item the robot had
     * merely reserved (never one it is carrying — carry rules fire first),
     * returning that resource to the pool instead of pinning it for the whole
     * charge cycle; without this a low-battery robot that had claimed an inbound
     * item would leak the claim exactly as a parking robot would.
     *
     * @param robot the acting robot
     * @returns true if the robot now holds a charger reservation, false if every
     *   charger is occupied and none was already held
     */
    private actReserveCharger(robot: Robot): boolean {
        if (this.occupiedByChargerOf(robot) !== undefined) {
            return true;
        }
        const charger = this.nearestChargerCell(robot, true);
        if (charger === undefined) {
            return false;
        }
        if (robot.carrying === undefined) {
            this.releaseClaims(robot);
        }
        charger.occupiedBy = robot.id;
        robot.chargerId = charger.id;
        return true;
    }

    /**
     * Action: charge (path -> connect -> refill). Assumes the robot has already
     * reserved a charger via {@link actReserveCharger}; a no-op otherwise, so the
     * robot idles and the policy retries (typically by reserving first). Paths
     * onto the reserved charger cell (charger cells are walkable, so `moveToward`
     * lands on them) and refills by one tick's worth once connected. Unlike the
     * old bundled action it does NOT auto-release at a high-water mark — the
     * policy decides when to `releaseCharger()` (e.g. by watching `currentCharge`
     * while `isCharging`), so the release threshold lives in the DSL, not here.
     */
    private actCharge(robot: Robot): void {
        const charger = this.occupiedByChargerOf(robot);
        if (charger === undefined) {
            return;
        }

        robot.activity = "toCharger";
        if (!this.moveToward(robot, { x: charger.x, y: charger.y })) {
            // still en route to the reserved charger; refill waits until we connect.
            return;
        }

        // connected (on the charger cell): refill by one tick's worth.
        robot.activity = "charging";
        robot.goal = undefined;
        robot.path = [];
        robot.battery = Math.min(
            MAX_BATTERY,
            robot.battery + this.chargePerTick,
        );
    }

    /**
     * Action: release the robot's charger reservation and stop charging, freeing
     * the scarce charger for another robot. Flips the robot out of the charging
     * activity so it re-enters the normal rule ladder next tick. A no-op when the
     * robot holds no reservation.
     */
    private actReleaseCharger(robot: Robot): void {
        if (robot.chargerId === undefined) {
            return;
        }
        this.releaseCharger(robot);
        if (robot.activity === "charging" || robot.activity === "toCharger") {
            robot.activity = "idle";
        }
    }

    /** Action: claim a pending order so no other robot can resolve it. */
    private actClaimOrder(robot: Robot, order: Order): void {
        if (order.claimedBy !== undefined || robot.orderId !== undefined) {
            return;
        }
        order.claimedBy = robot.id;
        robot.orderId = order.id;
    }

    /** Action: release the currently claimed order (e.g. it cannot be filled). */
    private actUnclaimOrder(robot: Robot): void {
        const order = this.findOrder(robot.orderId);
        if (order !== undefined) {
            order.claimedBy = undefined;
        }
        robot.orderId = undefined;
    }

    /**
     * Action: path to the nearest container stocking the claimed order's color
     * and, on arrival, withdraw one item (start carrying it). A no-op without a
     * claimed order, when already carrying, or when the color is out of stock.
     */
    private actPickupItemForOrder(robot: Robot): void {
        if (robot.carrying !== undefined) {
            return;
        }
        const order = this.findOrder(robot.orderId);
        if (order === undefined) {
            return;
        }
        const container = this.findStock(order.color);
        if (container === undefined) {
            return;
        }
        robot.activity = "toPickup";
        if (!this.moveToward(robot, { x: container.x, y: container.y })) {
            return;
        }
        // arrived: withdraw the stock (guarding against it vanishing en route).
        if (this.takeStock(order.color) !== undefined) {
            robot.carrying = order.color;
        }
    }

    /**
     * Action: path to a delivery pad and, on arrival, complete the claimed order
     * (drop the carried item, score it). A no-op unless carrying.
     */
    private actDeliverTo(robot: Robot, cell: Cell): void {
        if (robot.carrying === undefined) {
            return;
        }
        robot.activity = "toDropoff";
        if (!this.moveToward(robot, cell)) {
            return;
        }
        this.completeOrder(robot);
        robot.carrying = undefined;
        this.goIdle(robot);
    }

    /**
     * Action: path to the input slot and, on arrival, pick up an unclaimed
     * inbound item for put-away (claim + start carrying it). A no-op when already
     * carrying or when no inbound item / storage room is available.
     */
    private actPickupIncomingDelivery(robot: Robot): void {
        if (robot.carrying !== undefined) {
            return;
        }
        // claim an inbound item once, holding the claim while we path to it.
        if (robot.inboundId === undefined) {
            const item = this.firstUnclaimedInbound();
            if (item === undefined || this.findRoom() === undefined) {
                return;
            }
            item.claimedBy = robot.id;
            robot.inboundId = item.id;
        }
        robot.activity = "toInput";
        if (!this.moveToward(robot, this.inputSlot)) {
            return;
        }
        // arrived: take the claimed inbound item into hand.
        const item = this.takeInbound(robot.inboundId);
        if (item === undefined) {
            robot.inboundId = undefined;
            return;
        }
        robot.carrying = item.color;
        robot.inboundId = undefined;
    }

    /**
     * Action: path to a storage target and, on arrival, store the carried item
     * into any container with free capacity. A no-op unless carrying; if every
     * container filled en route the item is lost and the robot resets.
     */
    private actStoreTo(robot: Robot, cell: Cell): void {
        if (robot.carrying === undefined) {
            return;
        }
        robot.activity = "toStore";
        if (!this.moveToward(robot, cell)) {
            return;
        }
        if (this.storeItem(robot)) {
            this.putAway += 1;
        }
        // storing consumes any slot the robot had reserved; free it either way so
        // a store that fell through (all full) never leaks the reservation.
        this.releaseStorageSlot(robot);
        robot.carrying = undefined;
        this.goIdle(robot);
    }

    // ---- query primitives (policy-invoked, read-only) ----

    /**
     * @param robot the querying robot
     * @param freeOnly when true, ignore chargers that are already occupied
     * @returns the nearest matching charger, or undefined if none
     */
    private nearestChargerCell(
        robot: Robot,
        freeOnly: boolean,
    ): Charger | undefined {
        let best: Charger | undefined;
        let bestD = Infinity;
        for (const charger of this.chargers) {
            if (freeOnly && charger.occupiedBy !== undefined) {
                continue;
            }
            const d =
                Math.abs(robot.x - charger.x) + Math.abs(robot.y - charger.y);
            if (d < bestD) {
                bestD = d;
                best = charger;
            }
        }
        return best;
    }

    /** @returns the charger this robot has reserved/occupies, if any. */
    private occupiedByChargerOf(robot: Robot): Charger | undefined {
        if (robot.chargerId === undefined) {
            return undefined;
        }
        for (const charger of this.chargers) {
            if (charger.id === robot.chargerId) {
                return charger;
            }
        }
        return undefined;
    }

    /** @returns the count of currently unoccupied chargers. */
    private countFreeChargers(): number {
        let count = 0;
        for (const charger of this.chargers) {
            if (charger.occupiedBy === undefined) {
                count += 1;
            }
        }
        return count;
    }

    /** @returns the oldest unclaimed pending order, or undefined. */
    private oldestPendingOrder(): Order | undefined {
        for (const order of this.orders) {
            if (order.claimedBy === undefined) {
                return order;
            }
        }
        return undefined;
    }

    /**
     * @returns the oldest unclaimed pending order whose color is currently in
     * stock, or undefined when no pending order can be filled right now. Mirrors
     * the old assignWork claim loop (index-priority, stock-gated) so a robot only
     * commits to fulfillment work it can actually complete — orders that can't be
     * filled are left for the put-away flow to make room instead of being claimed
     * and released in a churn.
     */
    private stockedPendingOrder(): Order | undefined {
        for (const order of this.orders) {
            if (order.claimedBy !== undefined) {
                continue;
            }
            if (this.findStock(order.color) !== undefined) {
                return order;
            }
        }
        return undefined;
    }

    /** @returns the newest unclaimed pending order, or undefined. */
    private newestPendingOrder(): Order | undefined {
        for (let i = this.orders.length - 1; i >= 0; i -= 1) {
            const order = this.orders[i]!;
            if (order.claimedBy === undefined) {
                return order;
            }
        }
        return undefined;
    }

    /** @returns the count of unclaimed, pending orders. */
    private countPendingOrders(): number {
        let count = 0;
        for (const order of this.orders) {
            if (order.claimedBy === undefined) {
                count += 1;
            }
        }
        return count;
    }

    /** @returns the internal order an Order handle refers to, if still pending. */
    private resolveOrder(value: WplValue | undefined): Order | undefined {
        if (typeof value !== "object" || value === null) {
            return undefined;
        }
        const id = numField(value as WplHandle, "id");
        return id === undefined ? undefined : this.findOrder(id);
    }

    /** @returns the first unclaimed inbound item, or undefined. */
    private firstUnclaimedInbound(): Inbound | undefined {
        for (const item of this.inbound) {
            if (item.claimedBy === undefined) {
                return item;
            }
        }
        return undefined;
    }

    /**
     * @param robot the querying robot (holds the claimed order)
     * @returns a handle for the container stocking the claimed order's color, as
     * the "item" to fetch; none without a claimed order or when out of stock.
     */
    private nearestItemForOrder(robot: Robot): Container | undefined {
        const order = this.findOrder(robot.orderId);
        if (order === undefined) {
            return undefined;
        }
        return this.findStock(order.color);
    }

    /** @returns the location of the given "item" (its stocking container). */
    private itemLocation(item: WplHandle): WplMaybe {
        const x = numField(item, "x");
        const y = numField(item, "y");
        if (x === undefined || y === undefined) {
            return Maybe.none();
        }
        return Maybe.some(targetHandle(x, y));
    }

    // ---- handle encoders (opaque domain values crossing the interpreter) ----

    /** @returns a Maybe<Target> handle for a charger cell. */
    private chargerHandle(charger: Charger | undefined): WplMaybe {
        if (charger === undefined) {
            return Maybe.none();
        }
        return Maybe.some(targetHandle(charger.x, charger.y));
    }

    /** @returns a Maybe<Order> handle for a pending order. */
    private orderHandle(order: Order | undefined): WplMaybe {
        if (order === undefined) {
            return Maybe.none();
        }
        return Maybe.some({ __handle: `order:${order.id}`, id: order.id });
    }

    /** @returns a Maybe<Item> handle carrying its stocking container's cell. */
    private itemHandle(container: Container | undefined): WplMaybe {
        if (container === undefined) {
            return Maybe.none();
        }
        return Maybe.some({
            __handle: `item:${container.id}`,
            x: container.x,
            y: container.y,
        });
    }

    /** @returns a Maybe<Target> handle for the robot's nearest dropoff pad. */
    private dropoffHandle(robot: Robot): WplMaybe {
        const cell = this.nearestDropoff(robot);
        return Maybe.some(targetHandle(cell.x, cell.y));
    }

    /** @returns a Maybe<Target> handle for the nearest free storage slot. */
    private storageSlotHandle(): WplMaybe {
        const room = this.findRoom();
        if (room === undefined) {
            return Maybe.none();
        }
        return Maybe.some(targetHandle(room.x, room.y));
    }

    /**
     * Action + query in one: reserve a storage slot for this robot and return its
     * cell, holding the same slot stably across the whole approach. The put-away
     * analogue of `reserveCharger()` (paired with `nearestFreeStorageSlot()`'s
     * instability the way `reserveCharger` is to `nearestFreeCharger`).
     *
     * Idempotent: if the robot already holds a reservation whose container still
     * has room for it, that same cell comes back every tick — so a robot mid-walk
     * never sees its target shift because another robot filled or drained a
     * different container. Only when the robot holds no (valid) reservation does
     * it claim a fresh free slot, decrementing that container's free count so no
     * other robot can commit to the same last slot.
     *
     * @param robot the acting robot
     * @returns the reserved storage cell, or none if every container is full
     *   (all slots stored or already reserved)
     */
    private reserveStorageSlot(robot: Robot): WplMaybe {
        const held = this.reservedContainerOf(robot);
        if (held !== undefined) {
            return Maybe.some(targetHandle(held.x, held.y));
        }
        // stale robot-side id (e.g. its container filled around it): drop it and
        // reserve afresh below.
        robot.storageId = undefined;
        const container = this.findRoom();
        if (container === undefined) {
            return Maybe.none();
        }
        container.reservedBy.push(robot.id);
        robot.storageId = container.id;
        return Maybe.some(targetHandle(container.x, container.y));
    }

    /**
     * The container this robot currently holds a valid storage reservation in, or
     * undefined. A reservation is valid only while both the robot-side id and the
     * container-side `reservedBy` entry agree, so a reservation cleared on one
     * side (release/store) is never mistaken for live.
     *
     * @param robot the querying robot
     * @returns the reserved container, or undefined if none is held
     */
    private reservedContainerOf(robot: Robot): Container | undefined {
        if (robot.storageId === undefined) {
            return undefined;
        }
        for (const container of this.containers) {
            if (
                container.id === robot.storageId &&
                container.reservedBy.includes(robot.id)
            ) {
                return container;
            }
        }
        return undefined;
    }

    /**
     * Release the storage-slot reservation a robot holds, if any, clearing both
     * the robot-side id and the container-side `reservedBy` entry so the slot
     * returns to the pool. Idempotent. Mirrors {@link releaseCharger}.
     *
     * @param robot the robot to release the reservation for
     */
    private releaseStorageSlot(robot: Robot): void {
        if (robot.storageId === undefined) {
            return;
        }
        for (const container of this.containers) {
            const idx = container.reservedBy.indexOf(robot.id);
            if (idx >= 0) {
                container.reservedBy.splice(idx, 1);
            }
        }
        robot.storageId = undefined;
    }

    /**
     * Advance one cell along the cached path (ADR-0009). The path is recomputed
     * when missing, stale (older than `recomputePathAfterTicks`), or when the
     * next cell is blocked by another robot — the block case yields the legible
     * "wait and replan" aisle queuing rather than gridlock.
     *
     * @param robot the moving robot
     */
    private advanceAlongPath(robot: Robot): void {
        const goal = robot.goal;
        if (goal === undefined) {
            return;
        }

        // invalidate a stale cache (freshness knob), then ensure we have a path.
        if (robot.pathAge >= this.recomputePathAfterTicks) {
            robot.path = [];
        }
        if (robot.path.length === 0) {
            robot.path = this.planPath(robot, goal);
            robot.pathAge = 0;
        }

        const next = robot.path[0];
        if (next === undefined) {
            // no route right now (fully boxed in); wait and replan next tick.
            robot.pathAge = this.recomputePathAfterTicks;
            return;
        }

        if (this.isRobotAt(next.x, next.y)) {
            // blocked by another robot: wait and force a replan next tick.
            robot.path = [];
            robot.pathAge = this.recomputePathAfterTicks;
            this.blockedEvents += 1;
            return;
        }

        robot.x = next.x;
        robot.y = next.y;
        robot.path.shift();
        robot.pathAge += 1;
    }

    /**
     * Set a robot's navigation goal and clear its cached path so the next move
     * plans fresh toward the new goal.
     *
     * @param robot the robot to retarget
     * @param goal the new goal cell
     */
    private setGoal(robot: Robot, goal: Cell): void {
        robot.goal = goal;
        robot.path = [];
        robot.pathAge = 0;
    }

    /**
     * Snapshot A* over the free grid toward a cell adjacent to `goal` (or the
     * goal itself when it is a walkable cell). Storage cells are permanent
     * obstacles; other robots at their current cells are dynamic obstacles
     * (ADR-0009). The robot's own cell is never treated as blocked.
     *
     * @param robot the robot planning a route
     * @param goal the destination (may itself be an impassable container cell)
     * @returns the path as a list of cells (excluding the start), possibly empty
     */
    private planPath(robot: Robot, goal: Cell): Cell[] {
        // if the goal cell is impassable (a container), aim for a free cell
        // adjacent to it; otherwise aim for the goal directly.
        const targets = this.isWalkable(goal.x, goal.y)
            ? [goal]
            : this.neighbors(goal.x, goal.y).filter((c) =>
                  this.isWalkable(c.x, c.y),
              );
        if (targets.length === 0) {
            return [];
        }
        const targetSet = new Set(targets.map((c) => cellKey(c.x, c.y)));

        const start = { x: robot.x, y: robot.y };
        const startKey = cellKey(start.x, start.y);
        const cameFrom = new Map<string, Cell>();
        const gScore = new Map<string, number>([[startKey, 0]]);
        // simple array-backed frontier; grids here are small and one-cell steps
        // keep replans cheap (ADR-0003: punt performance until it bites).
        const open: Array<{ cell: Cell; f: number }> = [
            { cell: start, f: this.heuristic(start, targets) },
        ];
        const closed = new Set<string>();

        while (open.length > 0) {
            let bestIndex = 0;
            for (let i = 1; i < open.length; i += 1) {
                if (
                    (open[i]?.f ?? Infinity) < (open[bestIndex]?.f ?? Infinity)
                ) {
                    bestIndex = i;
                }
            }
            const current = open.splice(bestIndex, 1)[0];
            if (current === undefined) {
                break;
            }
            const currentKey = cellKey(current.cell.x, current.cell.y);
            if (targetSet.has(currentKey)) {
                return reconstruct(cameFrom, current.cell, startKey);
            }
            if (closed.has(currentKey)) {
                continue;
            }
            closed.add(currentKey);

            for (const nb of this.neighbors(current.cell.x, current.cell.y)) {
                const nbKey = cellKey(nb.x, nb.y);
                // treat the start cell as walkable even if a robot sits on it
                // (that robot is this one); other robots block.
                const passable =
                    this.isWalkable(nb.x, nb.y) &&
                    (nbKey === startKey || !this.isRobotAt(nb.x, nb.y));
                if (!passable && !targetSet.has(nbKey)) {
                    continue;
                }
                const tentative = (gScore.get(currentKey) ?? Infinity) + 1;
                if (tentative < (gScore.get(nbKey) ?? Infinity)) {
                    cameFrom.set(nbKey, current.cell);
                    gScore.set(nbKey, tentative);
                    open.push({
                        cell: nb,
                        f: tentative + this.heuristic(nb, targets),
                    });
                }
            }
        }
        return [];
    }

    /** Manhattan distance to the nearest of the target cells. */
    private heuristic(from: Cell, targets: readonly Cell[]): number {
        let best = Infinity;
        for (const t of targets) {
            const d = Math.abs(from.x - t.x) + Math.abs(from.y - t.y);
            if (d < best) {
                best = d;
            }
        }
        return best;
    }

    /** @returns the in-bounds 4-neighbors of a cell. */
    private neighbors(x: number, y: number): Cell[] {
        const result: Cell[] = [];
        if (x > 0) {
            result.push({ x: x - 1, y });
        }
        if (x < this.grid.width - 1) {
            result.push({ x: x + 1, y });
        }
        if (y > 0) {
            result.push({ x, y: y - 1 });
        }
        if (y < this.grid.height - 1) {
            result.push({ x, y: y + 1 });
        }
        return result;
    }

    /** @returns true when a cell is in-bounds and not a permanent obstacle. */
    private isWalkable(x: number, y: number): boolean {
        if (x < 0 || y < 0 || x >= this.grid.width || y >= this.grid.height) {
            return false;
        }
        return !this.blocked.has(cellKey(x, y));
    }

    /** @returns true when a robot currently occupies the given cell. */
    private isRobotAt(x: number, y: number): boolean {
        for (const robot of this.robots) {
            if (robot.x === x && robot.y === y) {
                return true;
            }
        }
        return false;
    }

    /** @returns true when the robot is on or 4-adjacent to the goal cell. */
    private isAdjacentOrOn(robot: Robot, goal: Cell): boolean {
        const d = Math.abs(robot.x - goal.x) + Math.abs(robot.y - goal.y);
        return d <= (this.isWalkable(goal.x, goal.y) ? 0 : 1);
    }

    /** @returns the dropoff cell nearest the robot by Manhattan distance. */
    private nearestDropoff(robot: Robot): Cell {
        let best = this.dropoff[0] ?? this.inputSlot;
        let bestD = Infinity;
        for (const cell of this.dropoff) {
            const d = Math.abs(robot.x - cell.x) + Math.abs(robot.y - cell.y);
            if (d < bestD) {
                bestD = d;
                best = cell;
            }
        }
        return best;
    }

    /** @returns the first container stocking the given color, if any. */
    private findStock(color: ItemColor): Container | undefined {
        for (const container of this.containers) {
            if (container.items.includes(color)) {
                return container;
            }
        }
        return undefined;
    }

    /**
     * Remove one item of the given color from the first container stocking it.
     *
     * @param color the color to withdraw
     * @returns the container it came from, or undefined if none stocked it
     */
    private takeStock(color: ItemColor): Container | undefined {
        for (const container of this.containers) {
            const idx = container.items.indexOf(color);
            if (idx >= 0) {
                container.items.splice(idx, 1);
                return container;
            }
        }
        return undefined;
    }

    /** @returns the order with the given id, if it is still pending. */
    private findOrder(id: number | undefined): Order | undefined {
        if (id === undefined) {
            return undefined;
        }
        for (const order of this.orders) {
            if (order.id === id) {
                return order;
            }
        }
        return undefined;
    }

    /** @returns the inbound item with the given id, if it is still waiting. */
    private findInbound(id: number | undefined): Inbound | undefined {
        if (id === undefined) {
            return undefined;
        }
        for (const item of this.inbound) {
            if (item.id === id) {
                return item;
            }
        }
        return undefined;
    }

    /**
     * Remove the inbound item with the given id from the input slot's queue.
     *
     * @param id the inbound item id (a robot's claimed put-away job)
     * @returns the removed item, or undefined if it was already gone
     */
    private takeInbound(id: number | undefined): Inbound | undefined {
        if (id === undefined) {
            return undefined;
        }
        const idx = this.inbound.findIndex((i) => i.id === id);
        if (idx < 0) {
            return undefined;
        }
        return this.inbound.splice(idx, 1)[0];
    }

    /**
     * @returns the first container with free capacity, if any. Reserved slots
     *   count against capacity exactly like stored items, so a container every
     *   free slot of which is already spoken-for by a `reserveStorageSlot()`
     *   holder is treated as full here.
     */
    private findRoom(): Container | undefined {
        for (const container of this.containers) {
            if (this.freeSlots(container) > 0) {
                return container;
            }
        }
        return undefined;
    }

    /**
     * Free slots in a container: capacity minus items already stored minus slots
     * currently reserved by robots mid-put-away. The single source of truth for
     * "is there room?" so reservations and stores never oversubscribe capacity.
     *
     * @param container the container to measure
     * @returns the number of unstored, unreserved slots (>= 0)
     */
    private freeSlots(container: Container): number {
        return (
            container.capacity -
            container.items.length -
            container.reservedBy.length
        );
    }

    /**
     * Store the robot's carried item, preferring the container it reserved a slot
     * in (so the item lands exactly where it committed) and falling back to the
     * first container with room otherwise. Enforces finite capacity.
     *
     * The reserved-container preference is not just cosmetic: reserved slots count
     * against `freeSlots`, so a container the robot itself filled by reservation
     * would look "full" to {@link findRoom} — without preferring its own
     * reservation a robot could fail to store into the very slot it holds.
     *
     * @param robot the robot storing its carried item
     * @returns true if it was stored, false if no container had room
     */
    private storeItem(robot: Robot): boolean {
        if (robot.carrying === undefined) {
            return false;
        }
        const container = this.reservedContainerOf(robot) ?? this.findRoom();
        if (
            container === undefined ||
            container.items.length >= container.capacity
        ) {
            return false;
        }
        container.items.push(robot.carrying);
        return true;
    }

    /**
     * Occasionally spawn a new inbound item at the input slot for the put-away
     * flow, drawn deterministically from the PRNG so the workload is
     * reproducible (ADR-0011). A modest cap keeps the queue from growing without
     * bound when robots are busy on the fulfillment flow.
     */
    private maybeSpawnInbound(): void {
        const MAX_WAITING = 12;
        if (this.inbound.length >= MAX_WAITING) {
            return;
        }
        // ~1-in-5 ticks an inbound item arrives.
        if (this.rng() < 0.2) {
            this.inbound.push({
                id: this.nextInboundId,
                color: this.randomColor(),
                claimedBy: undefined,
            });
            this.nextInboundId += 1;
        }
    }

    /**
     * Tick down TTL on all pending orders and expire any whose TTL has elapsed.
     * Expired orders are removed and the expired counter is bumped. A robot
     * working an expired order will discover it missing on arrival and reset.
     */
    private expireOrders(): void {
        let i = 0;
        while (i < this.orders.length) {
            const order = this.orders[i]!;
            order.ttlRemaining -= 1;
            if (order.ttlRemaining <= 0) {
                this.orders.splice(i, 1);
                this.expired += 1;
            } else {
                i += 1;
            }
        }
    }

    /**
     * Occasionally spawn a new order, drawn deterministically from the PRNG.
     * Keeps a modest cap on concurrent orders so the queue stays manageable,
     * and replaces fulfilled/expired orders over time.
     */
    private maybeSpawnOrders(): void {
        // the concurrent cap is the configured order count (a presenter dial).
        if (this.orders.length >= this.orderCount) {
            return;
        }
        // ~1-in-8 ticks a new order arrives.
        if (this.rng() < 0.125) {
            this.orders.push({
                id: this.nextOrderId,
                color: this.randomColor(),
                claimedBy: undefined,
                createdAtTick: this.tickCount,
                ttlRemaining: this.orderTtlTicks,
                value: DEFAULT_ORDER_VALUE,
            });
            this.nextOrderId += 1;
        }
    }

    /**
     * Release whatever a robot had claimed (an order or an inbound item) and
     * reset it to idle. Used when the resource vanished before arrival.
     *
     * @param robot the robot to release and reset
     */
    /** Reset a robot to idle, releasing its job claims and clearing navigation. */
    private goIdle(robot: Robot): void {
        robot.activity = "idle";
        robot.goal = undefined;
        robot.path = [];
        // clear both the robot-side ids AND the record-side `claimedBy`, so an
        // order or inbound item a robot still had reserved when it goes idle is
        // returned to the pool rather than left pinned as a stale claim.
        this.releaseClaims(robot);
    }

    /**
     * Release any job the robot had reserved but not yet carried out: the order
     * it claimed and the inbound item it claimed, clearing both the robot-side
     * ids and the record-side `claimedBy` so the resources return to the pool for
     * another robot. Charger reservations and a carried item are left untouched —
     * this only frees *pending* work claims, not resources the robot is actively
     * using. Idempotent: a no-op when the robot holds no claims.
     *
     * @param robot the robot to release claims for
     */
    private releaseClaims(robot: Robot): void {
        const order = this.findOrder(robot.orderId);
        if (order !== undefined) {
            order.claimedBy = undefined;
        }
        robot.orderId = undefined;
        const item = this.findInbound(robot.inboundId);
        if (item !== undefined) {
            item.claimedBy = undefined;
        }
        robot.inboundId = undefined;
        // a storage-slot reservation is a pending put-away claim too: free it so
        // a robot that gives up on storing (parks / goes idle) does not pin a slot.
        this.releaseStorageSlot(robot);
    }

    /** Free the charger a robot reserved/occupied, if any. */
    private releaseCharger(robot: Robot): void {
        if (robot.chargerId === undefined) {
            return;
        }
        for (const charger of this.chargers) {
            if (charger.id === robot.chargerId) {
                charger.occupiedBy = undefined;
                break;
            }
        }
        robot.chargerId = undefined;
    }

    /**
     * Kill a robot whose battery is exhausted: it drops any carried item, frees
     * any charger reservation, and becomes a permanent obstacle (lost capacity).
     * Dead robots keep their cell, so pathing already routes around them.
     *
     * @param robot the robot to kill
     */
    private die(robot: Robot): void {
        // a robot carrying an ordered item that dies loses it; release the order
        // so another robot can pick it up again. Put-away items are simply lost.
        const order = this.findOrder(robot.orderId);
        if (order !== undefined) {
            order.claimedBy = undefined;
        }
        const item = this.findInbound(robot.inboundId);
        if (item !== undefined) {
            item.claimedBy = undefined;
        }
        this.releaseCharger(robot);
        this.releaseStorageSlot(robot);
        robot.carrying = undefined;
        robot.orderId = undefined;
        robot.inboundId = undefined;
        robot.goal = undefined;
        robot.path = [];
        robot.battery = 0;
        robot.activity = "dead";
    }

    /** Complete a robot's order: remove it, score it, and track latency. */
    private completeOrder(robot: Robot): void {
        const id = robot.orderId;
        if (id === undefined) {
            return;
        }
        const idx = this.orders.findIndex((o) => o.id === id);
        if (idx >= 0) {
            const order = this.orders[idx]!;
            const latency = this.tickCount - order.createdAtTick;
            this.totalFulfillmentLatency += latency;
            this.orders.splice(idx, 1);
            this.delivered += 1;
        }
    }

    /**
     * Lay out storage containers in a middle band with aisle columns between
     * them and clear aisle rows, then mark their cells impassable.
     *
     * @param width grid width
     * @param height grid height
     */
    private layoutStorage(width: number, height: number): void {
        const topMargin = Math.max(2, Math.floor(height / 6));
        const bottomMargin = Math.max(2, Math.floor(height / 6));
        let id = 0;
        // containers on every 3rd column and every 3rd row so single-cell
        // aisles separate them (robots path around; queue in the aisles). Stop
        // once the configured container count is reached (a presenter dial).
        for (let y = topMargin; y < height - bottomMargin; y += 3) {
            for (let x = 1; x < width - 1; x += 3) {
                if (id >= this.storageContainerCount) {
                    return;
                }
                this.containers.push({
                    id,
                    x,
                    y,
                    items: [],
                    capacity: this.storageCapacity,
                    reservedBy: [],
                });
                this.blocked.add(cellKey(x, y));
                id += 1;
            }
        }
    }

    /**
     * Place the scarce chargers along the bottom row, spread outward from the
     * center so they sit near where robots start and deliver (the survival loop
     * must be viable) while staying off the dropoff zone and input slot. Fewer
     * chargers than robots is the point (contention); a request for more than
     * fit is capped.
     *
     * @param count the desired number of chargers
     * @param width grid width
     * @param height grid height
     */
    private layoutChargers(count: number, width: number, height: number): void {
        const y = height - 1;
        const cx = Math.floor(width / 2);
        let id = 0;
        // walk outward from center (cx, cx-2, cx+2, cx-4, ...) placing chargers
        // on the first free, non-dropoff, non-input cells encountered.
        for (let step = 0; step < width && id < count; step += 1) {
            const offset =
                (step % 2 === 0 ? -1 : 1) * (Math.ceil(step / 2) * 2);
            const x = cx + offset;
            if (
                this.isWalkable(x, y) &&
                !this.isDropoffCell(x, y) &&
                !(x === this.inputSlot.x && y === this.inputSlot.y) &&
                !this.chargers.some((c) => c.x === x && c.y === y)
            ) {
                this.chargers.push({ id, x, y, occupiedBy: undefined });
                id += 1;
            }
        }
    }

    /**
     * Seed each container with a deterministic handful of colored items, never
     * exceeding its finite capacity (put-away is bounded).
     */
    private seedStock(): void {
        // containers start fully empty; stock accrues over ticks as the
        // put-away flow delivers inbound items to storage.
        for (const container of this.containers) {
            container.items = [];
        }
    }

    /** @returns a deterministic color from the closed palette. */
    private randomColor(): ItemColor {
        const idx = Math.floor(this.rng() * ITEM_COLORS.length);
        return ITEM_COLORS[idx] ?? "red";
    }

    /**
     * Pick a free, walkable, currently-unoccupied start cell near the dropoff
     * zone, scanning upward from the bottom.
     *
     * @param occupied cells already taken by earlier robots
     * @returns a free start cell
     */
    private pickStartCell(occupied: Set<string>): Cell {
        for (let y = this.grid.height - 2; y >= 0; y -= 1) {
            for (let x = 0; x < this.grid.width; x += 1) {
                const key = cellKey(x, y);
                if (
                    this.isWalkable(x, y) &&
                    !occupied.has(key) &&
                    !this.isDropoffCell(x, y)
                ) {
                    return { x, y };
                }
            }
        }
        return { x: 0, y: 0 };
    }

    /** @returns true when the cell is part of the dropoff zone. */
    private isDropoffCell(x: number, y: number): boolean {
        for (const cell of this.dropoff) {
            if (cell.x === x && cell.y === y) {
                return true;
            }
        }
        return false;
    }
}

/**
 * Reconstruct the path from A*'s came-from chain, returning the cells from the
 * first step (excluding the start) through the goal, in travel order.
 *
 * @param cameFrom the predecessor map keyed by cell
 * @param goal the reached goal cell
 * @param startKey the key of the start cell (the reconstruction terminator)
 * @returns the ordered path excluding the start cell
 */
function reconstruct(
    cameFrom: Map<string, Cell>,
    goal: Cell,
    startKey: string,
): Cell[] {
    const path: Cell[] = [];
    let current: Cell | undefined = goal;
    while (
        current !== undefined &&
        cellKey(current.x, current.y) !== startKey
    ) {
        path.unshift(current);
        current = cameFrom.get(cellKey(current.x, current.y));
    }
    return path;
}

/**
 * Format the rule that owned a robot's tick into the short label the debug
 * overlay shows: `rule "<description>"` for a matched rule, `default` for the
 * floor, and `—` when a `done` short-circuited before any rule body ran.
 *
 * @param decision the owning-rule report from {@link runPolicy}
 * @returns the display label for {@link RobotState.currentRule}
 */
function describeDecision(decision: PolicyDecision): string {
    switch (decision.kind) {
        case "rule":
            return `rule "${decision.description}"`;
        case "default":
            return "default";
        case "none":
            return "—";
    }
}

/** @returns a stable string key for a grid cell. */
function cellKey(x: number, y: number): string {
    return `${x},${y}`;
}

/** @returns an opaque Target handle for a grid cell (carries its coordinates). */
function targetHandle(x: number, y: number): WplHandle {
    return { __handle: `target:${x},${y}`, x, y };
}

/**
 * Decode a Target argument into a plain cell. The type checker guarantees the
 * value is a Target handle carrying `x`/`y`, so a missing field is a bug.
 */
function targetArg(value: WplValue | undefined): Cell {
    const handle = handleArg(value);
    const x = numField(handle, "x");
    const y = numField(handle, "y");
    if (x === undefined || y === undefined) {
        throw new Error("Target argument is missing its coordinates");
    }
    return { x, y };
}

/** Narrow an argument value to an opaque handle, or throw (a type-check bug). */
function handleArg(value: WplValue | undefined): WplHandle {
    if (typeof value !== "object" || value === null || !("__handle" in value)) {
        throw new Error("Expected an opaque handle argument");
    }
    return value as WplHandle;
}

/** @returns a numeric field of a handle, or undefined if absent/non-numeric. */
function numField(handle: WplHandle, key: string): number | undefined {
    const v = handle[key];
    return typeof v === "number" ? v : undefined;
}
