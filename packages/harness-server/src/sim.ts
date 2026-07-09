// the quantized-grid tick engine (ADR-0007, ADR-0008, ADR-0009). This is the
// pure, transport-free core of the sim: a discrete 64x64 grid on which N
// robots take exactly one action per tick. Robots evaluate SEQUENTIALLY in
// index order 0->7 and each action COMMITS before the next robot evaluates, so
// there are no claim races or move conflicts and the whole sim is deterministic
// given a seed (ADR-0008/0011). No DOM, no electron, no `ws` — the session wraps
// this in a timer and the renderer interpolates over the discrete snapshots.
//
// Sim 2a adds the first real warehouse flow (fulfillment) plus the pathing that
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

/** The target robot count for the demo (ADR-0008: 8 robots, index order 0->7). */
export const ROBOT_COUNT = 8;

/**
 * Default grid edge length. The demo runs a 64x64 quantized grid (ADR-0007) —
 * coarser than the earlier 256x256 and plenty for the demo. All layout math
 * (I/O zones, storage band, dropoff span) is derived from the grid dimensions,
 * so this is the single knob to change the granularity; the renderer follows
 * automatically from the snapshot's grid dims.
 */
export const DEFAULT_GRID_SIZE = 64;

/**
 * Default path-cache freshness knob (ADR-0009). A robot's cached path is
 * recomputed after this many ticks even without a block, exposing the
 * freshness/cost tradeoff the AI will later tune from telemetry.
 */
export const DEFAULT_RECOMPUTE_PATH_AFTER_TICKS = 8;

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

/** The lifecycle state of a robot under the built-in fulfillment behavior. */
export type RobotActivity = "idle" | "toPickup" | "toDropoff";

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
}

/** A storage container placed on the grid, holding a finite list of items. */
export interface StorageState {
    readonly id: number;
    readonly x: number;
    readonly y: number;
    /** The colors of the items currently stored here. */
    readonly items: readonly ItemColor[];
}

/** A pending fulfillment order requesting an item of a given color. */
export interface OrderState {
    readonly id: number;
    readonly color: ItemColor;
    /** True once a robot has claimed this order (index-priority; no races). */
    readonly claimed: boolean;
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
    /** Cumulative count of orders delivered so far this run. */
    readonly delivered: number;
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
}

/** A storage container with mutable stock, tracked internally. */
interface Container {
    id: number;
    x: number;
    y: number;
    items: ItemColor[];
}

/** A pending order, tracked internally. */
interface Order {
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
    /** The order this robot is currently working, if any. */
    orderId: number | undefined;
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
    private readonly rng: () => number;
    private readonly recomputePathAfterTicks: number;
    private tickCount = 0;
    private delivered = 0;
    private nextOrderId = 0;

    private readonly inputSlot: Cell;
    private readonly dropoff: Cell[];
    /** Cells that are permanently impassable (storage containers). */
    private readonly blocked: Set<string>;

    constructor(options: GridSimOptions = {}) {
        const width = options.width ?? DEFAULT_GRID_SIZE;
        const height = options.height ?? DEFAULT_GRID_SIZE;
        const robotCount = options.robotCount ?? ROBOT_COUNT;
        this.grid = { width, height };
        this.rng = mulberry32(options.seed ?? 1);
        this.recomputePathAfterTicks =
            options.recomputePathAfterTicks ??
            DEFAULT_RECOMPUTE_PATH_AFTER_TICKS;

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

        // seed initial stock and a queue of orders from the deterministic PRNG.
        this.seedStock();
        this.orders = [];
        this.seedOrders(Math.max(4, robotCount));

        // start robots just above the dropoff zone in distinct free cells.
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
                orderId: undefined,
                goal: undefined,
                path: [],
                pathAge: 0,
            });
        }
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
                ...(r.carrying === undefined ? {} : { carrying: r.carrying }),
            })),
            inputSlot: this.inputSlot,
            dropoff: this.dropoff.map((c) => ({ x: c.x, y: c.y })),
            storage: this.containers.map((c) => ({
                id: c.id,
                x: c.x,
                y: c.y,
                items: [...c.items],
            })),
            orders: this.orders.map((o) => ({
                id: o.id,
                color: o.color,
                claimed: o.claimedBy !== undefined,
            })),
            delivered: this.delivered,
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
        for (const robot of this.robots) {
            this.stepRobot(robot);
        }
        this.tickCount += 1;
        return this.snapshot();
    }

    /**
     * Run one robot's built-in fulfillment logic for a tick: pick up work when
     * idle, then advance along the cached path toward the current goal, and act
     * (pick up / deliver) on arrival.
     *
     * @param robot the robot to advance
     */
    private stepRobot(robot: Robot): void {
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

        // arrived adjacent to the goal (pickup at a container / dropoff zone).
        if (this.isAdjacentOrOn(robot, robot.goal)) {
            this.actOnArrival(robot);
            return;
        }

        this.advanceAlongPath(robot);
    }

    /**
     * Assign an idle robot the next unclaimed order whose color is in stock,
     * claiming it (index-priority; robot 3 sees robot 2's claim, ADR-0008) and
     * routing it to the storing container.
     *
     * @param robot the idle robot to assign work to
     */
    private assignWork(robot: Robot): void {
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
    }

    /**
     * Act when a robot reaches its goal: pick the item up at the container, or
     * deliver it at the dropoff zone.
     *
     * @param robot the robot that has arrived at its goal
     */
    private actOnArrival(robot: Robot): void {
        if (robot.activity === "toPickup") {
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
            return;
        }

        // toDropoff: deliver, complete the order, and go idle.
        this.completeOrder(robot);
        robot.carrying = undefined;
        robot.activity = "idle";
        robot.goal = undefined;
        robot.path = [];
        robot.orderId = undefined;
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

    /** Release a robot's claimed order (stock vanished) and reset it to idle. */
    private releaseWork(robot: Robot): void {
        const order = this.findOrder(robot.orderId);
        if (order !== undefined) {
            order.claimedBy = undefined;
        }
        robot.activity = "idle";
        robot.goal = undefined;
        robot.path = [];
        robot.orderId = undefined;
    }

    /** Complete a robot's order: remove it and bump the delivered counter. */
    private completeOrder(robot: Robot): void {
        const id = robot.orderId;
        if (id === undefined) {
            return;
        }
        const idx = this.orders.findIndex((o) => o.id === id);
        if (idx >= 0) {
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
        // aisles separate them (robots path around; queue in the aisles).
        for (let y = topMargin; y < height - bottomMargin; y += 3) {
            for (let x = 1; x < width - 1; x += 3) {
                this.containers.push({ id, x, y, items: [] });
                this.blocked.add(cellKey(x, y));
                id += 1;
            }
        }
    }

    /** Seed each container with a deterministic handful of colored items. */
    private seedStock(): void {
        for (const container of this.containers) {
            const count = 1 + Math.floor(this.rng() * 3);
            for (let i = 0; i < count; i += 1) {
                container.items.push(this.randomColor());
            }
        }
    }

    /** Seed the initial pending-order queue with deterministic colors. */
    private seedOrders(count: number): void {
        for (let i = 0; i < count; i += 1) {
            this.orders.push({
                id: this.nextOrderId,
                color: this.randomColor(),
                claimedBy: undefined,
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
