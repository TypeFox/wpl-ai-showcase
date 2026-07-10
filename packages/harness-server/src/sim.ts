// the quantized-grid tick engine (ADR-0007, ADR-0008, ADR-0009). This is the
// pure, transport-free core of the sim: a discrete 64x64 grid on which N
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
export const DEFAULT_RECOMPUTE_PATH_AFTER_TICKS = 8;

/**
 * The number of chargers on the grid. Deliberately fewer than {@link ROBOT_COUNT}
 * so charging is a scarce, contended resource (IMPL-PART-2-RESOLVED.md §2):
 * charge too eagerly and throughput starves; too lazily and robots die.
 */
export const CHARGER_COUNT = 3;

/** Full battery level; robots start fully charged. */
export const MAX_BATTERY = 100;

/** Default battery units drained per tick while a robot is not charging. */
export const DEFAULT_BATTERY_DRAIN_PER_TICK = 0.2;

/** Battery units restored per tick while a robot sits on a charger. */
export const DEFAULT_CHARGE_PER_TICK = 5;

/**
 * Battery fraction (0..1) below which a robot abandons work and seeks a charger.
 * Above it the robot keeps working; below it survival takes priority.
 */
export const LOW_BATTERY_FRACTION = 0.3;

/**
 * Battery fraction (0..1) at or above which a charging robot returns to work.
 * The gap to {@link LOW_BATTERY_FRACTION} creates hysteresis so robots do not
 * thrash on and off the scarce chargers.
 */
export const CHARGED_ENOUGH_FRACTION = 0.8;

/** Default finite capacity of each storage container (put-away is bounded). */
export const DEFAULT_STORAGE_CAPACITY = 1;

/**
 * Default TTL (in ticks) for newly created orders. Delivered before TTL =
 * scored; expired = penalty. A generous default so the built-in hardcoded
 * behavior has room to fulfill; presenters dial this down to manufacture
 * pressure.
 */
export const DEFAULT_ORDER_TTL_TICKS = 200;

/** Default per-color order value — uniform to start; tunable later. */
export const DEFAULT_ORDER_VALUE = 1;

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
export const DEFAULT_STORAGE_CONTAINER_COUNT = 24;

/**
 * Default robot carry capacity (IMPL-PART-2-RESOLVED.md §2 dial). The built-in
 * behavior carries one item per trip, so a capacity of 1 is the natural floor;
 * the dial is exposed so presenters can widen it once multi-item trips exist.
 */
export const DEFAULT_CARRY_CAPACITY = 1;

/** The closed palette of item/order colors used by the fulfillment flow. */
export const ITEM_COLORS = ["red", "green", "blue", "yellow"] as const;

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

/**
 * The lifecycle state of a robot under the built-in behavior. Fulfillment
 * (`toPickup`/`toDropoff`) and put-away (`toInput`/`toStore`) both drive the
 * same robots; the battery economy adds `toCharger`/`charging` and the terminal
 * `dead` state (a robot whose battery is exhausted — a permanent obstacle).
 */
export type RobotActivity =
    | "idle"
    | "toPickup"
    | "toDropoff"
    | "toInput"
    | "toStore"
    | "toCharger"
    | "charging"
    | "dead";

/** A single robot's discrete state at a tick boundary. */
export interface RobotState {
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
}

/** A storage container placed on the grid, holding a finite list of items. */
export interface StorageState {
    readonly id: number;
    readonly x: number;
    readonly y: number;
    /** The colors of the items currently stored here. */
    readonly items: readonly ItemColor[];
    /** The finite capacity of this container (put-away is bounded). */
    readonly capacity: number;
}

/** A charger cell; robots occupy it to recharge (scarce, contended). */
export interface ChargerState {
    readonly id: number;
    readonly x: number;
    readonly y: number;
}

/** An inbound item waiting at the input slot to be put away. */
export interface InboundState {
    readonly id: number;
    readonly color: ItemColor;
    /** True once a robot has claimed this inbound item for put-away. */
    readonly claimed: boolean;
}

/** A pending fulfillment order requesting an item of a given color. */
export interface OrderState {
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
    /** The current navigation goal cell, if the robot is moving. */
    goal: Cell | undefined;
    /** The cached path (excluding the current cell), consumed one cell per tick. */
    path: Cell[];
    /** Age in ticks of the cached path, for `recomputePathAfterTicks`. */
    pathAge: number;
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

        // seed initial stock and a queue of orders from the deterministic PRNG.
        this.seedStock();
        this.orders = [];
        this.seedOrders(this.orderCount);
        // the put-away flow's inbound stream starts empty; items arrive over
        // ticks at the input slot (see maybeSpawnInbound).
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
                activity: "idle",
                carrying: undefined,
                battery: MAX_BATTERY,
                orderId: undefined,
                inboundId: undefined,
                chargerId: undefined,
                goal: undefined,
                path: [],
                pathAge: 0,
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
     * Run one robot's built-in behavior for a tick. Battery survival takes
     * priority over everything: a robot draws down its battery each active tick,
     * dies when it is exhausted (becoming a permanent obstacle), and abandons
     * work to seek a scarce charger once it dips below {@link LOW_BATTERY_FRACTION}.
     * Otherwise it services whichever flow it is assigned to — fulfillment first,
     * then put-away — advancing one cell along its cached path and acting on
     * arrival.
     *
     * @param robot the robot to advance
     */
    private stepRobot(robot: Robot): void {
        // dead robots never act again; they are pure obstacles (lost capacity).
        if (robot.activity === "dead") {
            return;
        }

        // charging occupies the robot in place, spending tick-time to refill.
        if (robot.activity === "charging") {
            this.charge(robot);
            return;
        }

        // low battery pre-empts work: drop any current job and head to a charger.
        if (
            robot.activity !== "toCharger" &&
            robot.battery <= LOW_BATTERY_FRACTION * MAX_BATTERY
        ) {
            this.seekCharger(robot);
        }

        // every active tick costs battery; exhaustion kills the robot in place.
        robot.battery = Math.max(0, robot.battery - this.batteryDrainPerTick);
        if (robot.battery <= 0) {
            this.die(robot);
            return;
        }

        if (robot.activity === "idle") {
            this.assignWork(robot);
            if (robot.activity === "idle") {
                // no work available; hold position this tick.
                return;
            }
        }

        if (robot.goal === undefined) {
            return;
        }

        // arrived adjacent to the goal (pickup / dropoff / store / charger).
        if (this.isAdjacentOrOn(robot, robot.goal)) {
            this.actOnArrival(robot);
            return;
        }

        this.advanceAlongPath(robot);
    }

    /**
     * Assign an idle robot the highest-priority available job. Fulfillment (an
     * order whose color is in stock) wins over put-away (an inbound item to
     * store) so orders drain first under contention; both draw from the same
     * pool of robots. Claims are index-priority (robot 3 sees robot 2's claim,
     * ADR-0008).
     *
     * @param robot the idle robot to assign work to
     */
    private assignWork(robot: Robot): void {
        // fulfillment: claim an unclaimed order whose color is stocked.
        for (const order of this.orders) {
            if (order.claimedBy !== undefined) {
                continue;
            }
            const container = this.findStock(order.color);
            if (container === undefined) {
                continue;
            }
            order.claimedBy = robot.id;
            robot.orderId = order.id;
            robot.activity = "toPickup";
            this.setGoal(robot, { x: container.x, y: container.y });
            return;
        }

        // put-away: claim an unclaimed inbound item if a container has room.
        for (const item of this.inbound) {
            if (item.claimedBy !== undefined) {
                continue;
            }
            if (this.findRoom() === undefined) {
                break;
            }
            item.claimedBy = robot.id;
            robot.inboundId = item.id;
            robot.activity = "toInput";
            this.setGoal(robot, this.inputSlot);
            return;
        }
    }

    /**
     * Act when a robot reaches its goal, dispatching on its current activity:
     * pick up an ordered item, deliver it, collect an inbound item, store it, or
     * settle onto a charger.
     *
     * @param robot the robot that has arrived at its goal
     */
    private actOnArrival(robot: Robot): void {
        switch (robot.activity) {
            case "toPickup":
                this.arriveAtPickup(robot);
                return;
            case "toDropoff":
                this.arriveAtDropoff(robot);
                return;
            case "toInput":
                this.arriveAtInput(robot);
                return;
            case "toStore":
                this.arriveAtStore(robot);
                return;
            case "toCharger":
                this.arriveAtCharger(robot);
                return;
            default:
                return;
        }
    }

    /** Fulfillment: withdraw the ordered item and route to a dropoff. */
    private arriveAtPickup(robot: Robot): void {
        const order = this.findOrder(robot.orderId);
        const color = order?.color;
        const container =
            color === undefined ? undefined : this.takeStock(color);
        if (container === undefined || color === undefined) {
            // stock vanished before arrival; release the order and reset.
            this.releaseWork(robot);
            return;
        }
        robot.carrying = color;
        robot.activity = "toDropoff";
        this.setGoal(robot, this.nearestDropoff(robot));
    }

    /** Fulfillment: deliver, complete the order, and go idle. */
    private arriveAtDropoff(robot: Robot): void {
        this.completeOrder(robot);
        robot.carrying = undefined;
        this.goIdle(robot);
    }

    /** Put-away: collect the claimed inbound item and route to a container. */
    private arriveAtInput(robot: Robot): void {
        const item = this.takeInbound(robot.inboundId);
        const room = this.findRoom();
        if (item === undefined || room === undefined) {
            // the inbound item or the last free slot vanished; reset to idle.
            this.releaseWork(robot);
            return;
        }
        robot.carrying = item.color;
        robot.activity = "toStore";
        this.setGoal(robot, { x: room.x, y: room.y });
    }

    /** Put-away: store the carried item into a container with free capacity. */
    private arriveAtStore(robot: Robot): void {
        const color = robot.carrying;
        if (color === undefined || !this.storeItem(color)) {
            // no room anywhere now; drop the job (the item is lost) and reset.
            this.releaseWork(robot);
            robot.carrying = undefined;
            return;
        }
        this.putAway += 1;
        robot.carrying = undefined;
        this.goIdle(robot);
    }

    /** Battery: settle onto the reserved charger and begin charging. */
    private arriveAtCharger(robot: Robot): void {
        robot.activity = "charging";
        robot.goal = undefined;
        robot.path = [];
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

    /** @returns the first container with free capacity, if any. */
    private findRoom(): Container | undefined {
        for (const container of this.containers) {
            if (container.items.length < container.capacity) {
                return container;
            }
        }
        return undefined;
    }

    /**
     * Store one item of the given color in the first container with room,
     * enforcing finite capacity.
     *
     * @param color the color to store
     * @returns true if it was stored, false if every container was full
     */
    private storeItem(color: ItemColor): boolean {
        const container = this.findRoom();
        if (container === undefined) {
            return false;
        }
        container.items.push(color);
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
    private releaseWork(robot: Robot): void {
        const order = this.findOrder(robot.orderId);
        if (order !== undefined) {
            order.claimedBy = undefined;
        }
        const item = this.findInbound(robot.inboundId);
        if (item !== undefined) {
            item.claimedBy = undefined;
        }
        this.goIdle(robot);
    }

    /** Reset a robot to idle, clearing its job claims and navigation state. */
    private goIdle(robot: Robot): void {
        robot.activity = "idle";
        robot.goal = undefined;
        robot.path = [];
        robot.orderId = undefined;
        robot.inboundId = undefined;
    }

    /**
     * Charge a robot sitting on its charger by {@link chargePerTick}. Once it is
     * charged past {@link CHARGED_ENOUGH_FRACTION} it releases the (scarce)
     * charger and returns to idle so another robot can use it — the hysteresis
     * gap to {@link LOW_BATTERY_FRACTION} avoids thrashing.
     *
     * @param robot the robot currently charging
     */
    private charge(robot: Robot): void {
        robot.battery = Math.min(
            MAX_BATTERY,
            robot.battery + this.chargePerTick,
        );
        if (robot.battery >= CHARGED_ENOUGH_FRACTION * MAX_BATTERY) {
            this.releaseCharger(robot);
            this.goIdle(robot);
        }
    }

    /**
     * Send a low-battery robot to a free charger, abandoning any current job.
     * Reserves the nearest free charger (index-priority; a reserved charger is
     * not free to a later robot this tick). With no charger free the robot keeps
     * its current job — it will retry each tick and may die if none frees up,
     * which is the intended scarcity pressure.
     *
     * @param robot the low-battery robot seeking a charger
     */
    private seekCharger(robot: Robot): void {
        // already heading to (and holding a reservation on) a charger.
        if (robot.chargerId !== undefined) {
            return;
        }
        const charger = this.nearestFreeCharger(robot);
        if (charger === undefined) {
            return;
        }
        // give up any claimed job so another robot can take it.
        this.releaseWork(robot);
        charger.occupiedBy = robot.id;
        robot.chargerId = charger.id;
        robot.activity = "toCharger";
        this.setGoal(robot, { x: charger.x, y: charger.y });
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
        robot.carrying = undefined;
        robot.orderId = undefined;
        robot.inboundId = undefined;
        robot.goal = undefined;
        robot.path = [];
        robot.battery = 0;
        robot.activity = "dead";
    }

    /** @returns the nearest free charger to the robot, or undefined if none. */
    private nearestFreeCharger(robot: Robot): Charger | undefined {
        let best: Charger | undefined;
        let bestD = Infinity;
        for (const charger of this.chargers) {
            if (charger.occupiedBy !== undefined) {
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
        for (const container of this.containers) {
            const wanted = 1 + Math.floor(this.rng() * 3);
            const count = Math.min(wanted, container.capacity);
            for (let i = 0; i < count; i += 1) {
                container.items.push(this.randomColor());
            }
        }
    }

    /** Seed the initial pending-order queue with deterministic colors and TTL. */
    private seedOrders(count: number): void {
        for (let i = 0; i < count; i += 1) {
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

/** @returns a stable string key for a grid cell. */
function cellKey(x: number, y: number): string {
    return `${x},${y}`;
}
