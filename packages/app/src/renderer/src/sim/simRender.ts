// pure render-side math for the walking-skeleton sim. The harness reports the
// true state on a discrete tick grid (ADR-0007); this module interpolates
// between two successive tick snapshots for smooth motion and projects grid
// cells to isometric screen space. It is deliberately DOM-free so the geometry
// is directly unit-testable without a canvas or WebGPU device.

/** A robot's continuous position for a single interpolated frame. */
export interface RobotFrame {
    readonly id: number;
    readonly x: number;
    readonly y: number;
}

/** A 2D screen-space point (isometric projection output). */
export interface ScreenPoint {
    readonly sx: number;
    readonly sy: number;
}

/** An rgba color, each channel in [0, 1]. */
export type Rgba = readonly [number, number, number, number];

/** A grid cell coordinate (mirrors the wire `Cell`, kept local to stay DOM-free). */
interface GridCell {
    readonly x: number;
    readonly y: number;
}

/**
 * A single quad to draw in screen space: a center, a half-size, and a color.
 * Both the topology floor markings and the robots reduce to these, so the
 * WebGPU layer stays a thin instanced drawer over a flat list of tiles.
 */
export interface SceneTile {
    readonly cx: number;
    readonly cy: number;
    readonly hx: number;
    readonly hy: number;
    readonly color: Rgba;
}

/**
 * The closed item palette (mirrors `ITEM_COLORS` in the harness sim) mapped to
 * rgba so a carrying robot and stored stock can be tinted by item color. An
 * unknown name falls back via {@link itemColorRgba}.
 */
const ITEM_RGBA: Readonly<Record<string, Rgba>> = {
    red: [0.9, 0.3, 0.3, 1],
    green: [0.4, 0.85, 0.4, 1],
    blue: [0.35, 0.6, 0.95, 1],
    yellow: [0.95, 0.82, 0.3, 1],
};

/** A neutral grey used for unknown item colors and unstocked markers. */
const FALLBACK_ITEM_RGBA: Rgba = [0.7, 0.7, 0.7, 1];

/** A palette giving each robot a stable, distinct body color (by id). */
const ROBOT_RGBA: readonly Rgba[] = [
    [0.9, 0.3, 0.3, 1],
    [0.3, 0.7, 0.9, 1],
    [0.4, 0.85, 0.4, 1],
    [0.95, 0.8, 0.3, 1],
    [0.75, 0.45, 0.9, 1],
    [0.95, 0.55, 0.25, 1],
    [0.35, 0.85, 0.75, 1],
    [0.9, 0.5, 0.7, 1],
];

/** Dark, desaturated grey for a dead (battery-exhausted) robot: reads as inert. */
const DEAD_ROBOT_RGBA: Rgba = [0.32, 0.33, 0.36, 1];
/** Track color behind a robot's battery bar (dim, so the fill stands out). */
const BATTERY_TRACK_RGBA: Rgba = [0.12, 0.13, 0.16, 1];
/** Floor-marking color for a charger cell (electric teal, distinct from I/O). */
const CHARGER_RGBA: Rgba = [0.2, 0.75, 0.7, 1];

/**
 * Resolve an item color name to rgba, falling back to a neutral grey for any
 * name outside the closed palette.
 *
 * @param color the item color name (e.g. "red"), or undefined
 * @returns the rgba tint for that item
 */
export function itemColorRgba(color: string | undefined): Rgba {
    if (color === undefined) {
        return FALLBACK_ITEM_RGBA;
    }
    return ITEM_RGBA[color] ?? FALLBACK_ITEM_RGBA;
}

/** Clamp a value into the inclusive [0, 1] range. */
function clamp01(value: number): number {
    if (value < 0) {
        return 0;
    }
    if (value > 1) {
        return 1;
    }
    return value;
}

/**
 * Interpolate robot positions between two tick snapshots. Robots are matched by
 * id (not array position) so a reordered snapshot still animates correctly; a
 * robot present only in `next` (freshly seeded) snaps to its next position.
 *
 * @param prev positions at the earlier tick
 * @param next positions at the later tick
 * @param fraction progress in [0, 1] between the two ticks (clamped)
 * @returns one interpolated frame per robot in `next`
 */
export function interpolateRobots(
    prev: readonly RobotFrame[],
    next: readonly RobotFrame[],
    fraction: number,
): RobotFrame[] {
    const t = clamp01(fraction);
    const prevById = new Map<number, RobotFrame>();
    for (const robot of prev) {
        prevById.set(robot.id, robot);
    }

    const frames: RobotFrame[] = [];
    for (const target of next) {
        const from = prevById.get(target.id) ?? target;
        frames.push({
            id: target.id,
            x: from.x + (target.x - from.x) * t,
            y: from.y + (target.y - from.y) * t,
        });
    }
    return frames;
}

/**
 * Project a grid cell (gx, gy) to isometric screen space. The classic 2:1
 * isometric diamond: +x goes down-right, +y goes down-left, so the fixed
 * overhead/isometric camera (ADR-0007) keeps the whole warehouse legible.
 *
 * @param gx grid column (may be fractional for interpolated positions)
 * @param gy grid row
 * @param tile the half-width of a tile in screen units
 * @returns the projected screen point relative to the grid origin
 */
export function projectIso(gx: number, gy: number, tile: number): ScreenPoint {
    return {
        sx: (gx - gy) * tile,
        sy: (gx + gy) * (tile / 2),
    };
}

/** Floor-marking color for the fixed input/pickup slot (top of the grid). */
const INPUT_SLOT_RGBA: Rgba = [0.25, 0.55, 0.45, 1];
/** Floor-marking color for the fixed dropoff zone band (bottom of the grid). */
const DROPOFF_RGBA: Rgba = [0.5, 0.35, 0.2, 1];
/** Fill color for an impassable storage container block. */
const STORAGE_RGBA: Rgba = [0.34, 0.36, 0.44, 1];

/**
 * Fill color for a pathable (walkable) floor cell. Sits just barely above the
 * grid-footprint backing ([0.16, 0.18, 0.24]) so each cell reads as a distinct
 * unit without competing with the topology markings or robots drawn over it.
 */
const PATHABLE_RGBA: Rgba = [0.2, 0.22, 0.29, 1];
/**
 * Fraction of a cell a pathable diamond fills. Leaving a thin margin exposes the
 * darker footprint between tiles, so the walkable lattice reads as separated
 * units — enough to trace routes, subtle enough not to dominate the scene.
 */
const PATHABLE_INSET = 0.9;

/** The topology inputs {@link buildTopologyTiles} projects into scene tiles. */
export interface Topology {
    readonly inputSlot: GridCell;
    readonly dropoff: readonly GridCell[];
    readonly storage: readonly {
        readonly x: number;
        readonly y: number;
        /** The colors of the items currently stored here (Sim 2b). */
        readonly items?: readonly string[];
    }[];
    /** Charger cells (Sim 2b): flat floor markings robots occupy to recharge. */
    readonly chargers: readonly GridCell[];
    /** Inbound items queued at the input slot, in arrival order (Sim 2b). */
    readonly inbound: readonly { readonly color: string }[];
}

/**
 * Map a battery level in [0, 100] to a bar-fill color: green when healthy,
 * amber approaching the low-battery threshold, red when critically low. The
 * gradient makes a fleet-wide charge crunch legible at a glance.
 *
 * @param battery charge level in [0, 100]
 * @returns the rgba fill for that robot's battery bar
 */
export function batteryFillRgba(battery: number): Rgba {
    const level = clamp01(battery / 100);
    if (level > 0.6) {
        return [0.35, 0.85, 0.4, 1];
    }
    if (level > 0.3) {
        return [0.95, 0.78, 0.3, 1];
    }
    return [0.92, 0.35, 0.3, 1];
}

/**
 * Grid dimensions for {@link buildPathableTiles} (mirrors the wire `GridDims`,
 * kept local so this module stays DOM- and protocol-free).
 */
export interface PathableGrid {
    readonly width: number;
    readonly height: number;
}

/**
 * Project every pathable (walkable) grid cell into a subtle, distinct floor
 * diamond. A cell is pathable when no storage container occupies it — storage
 * blocks are the impassable obstacles A* routes around, so every other cell is
 * traversable, including the input/dropoff/charger markings drawn on top. Each
 * diamond is inset ({@link PATHABLE_INSET}) so the darker footprint shows
 * through as thin gaps, letting an observer read the set of routes as separated
 * units. Drawn before the topology markings so those stay legible on top. Pure
 * so the geometry is unit-testable without a canvas.
 *
 * @param grid the grid dimensions
 * @param storage the storage containers (the impassable cells to exclude)
 * @param tile the half-width of a tile in screen units (same as {@link projectIso})
 * @returns one subtle floor diamond per pathable cell
 */
export function buildPathableTiles(
    grid: PathableGrid,
    storage: readonly { readonly x: number; readonly y: number }[],
    tile: number,
): SceneTile[] {
    const blocked = new Set<string>();
    for (const cell of storage) {
        blocked.add(`${cell.x},${cell.y}`);
    }

    const tiles: SceneTile[] = [];
    for (let y = 0; y < grid.height; y++) {
        for (let x = 0; x < grid.width; x++) {
            if (blocked.has(`${x},${y}`)) {
                continue;
            }
            const p = projectIso(x, y, tile);
            tiles.push({
                cx: p.sx,
                cy: p.sy,
                hx: tile * PATHABLE_INSET,
                hy: (tile / 2) * PATHABLE_INSET,
                color: PATHABLE_RGBA,
            });
        }
    }
    return tiles;
}

/**
 * Project the fixed I/O topology into scene tiles in draw order: the input slot
 * and each dropoff cell as flat floor-marking diamonds first, then the storage
 * containers as raised blocks on top (they read as the obstacles A* routes
 * around). All geometry is derived here so it is unit-testable without a canvas;
 * the WebGPU layer just uploads the returned tiles.
 *
 * @param topology the fixed input slot, dropoff cells, and storage containers
 * @param tile the half-width of a tile in screen units (same as {@link projectIso})
 * @returns scene tiles, floor markings before storage blocks
 */
export function buildTopologyTiles(
    topology: Topology,
    tile: number,
): SceneTile[] {
    const tiles: SceneTile[] = [];

    // input slot + dropoff cells: flat floor diamonds, sized to fill a cell.
    const input = projectIso(topology.inputSlot.x, topology.inputSlot.y, tile);
    tiles.push({
        cx: input.sx,
        cy: input.sy,
        hx: tile,
        hy: tile / 2,
        color: INPUT_SLOT_RGBA,
    });
    for (const cell of topology.dropoff) {
        const p = projectIso(cell.x, cell.y, tile);
        tiles.push({
            cx: p.sx,
            cy: p.sy,
            hx: tile,
            hy: tile / 2,
            color: DROPOFF_RGBA,
        });
    }

    // charger cells: flat floor diamonds, drawn a touch smaller than the cell so
    // a robot sitting on one (drawn later, on top) still reads over the marking.
    for (const charger of topology.chargers) {
        const p = projectIso(charger.x, charger.y, tile);
        tiles.push({
            cx: p.sx,
            cy: p.sy,
            hx: tile * 0.85,
            hy: (tile / 2) * 0.85,
            color: CHARGER_RGBA,
        });
    }

    // inbound queue: a vertical stack of small item-colored markers rising above
    // the input slot, oldest at the bottom, so a growing put-away backlog is
    // visible right where items arrive.
    const inputPoint = projectIso(
        topology.inputSlot.x,
        topology.inputSlot.y,
        tile,
    );
    for (let i = 0; i < topology.inbound.length; i++) {
        const item = topology.inbound[i];
        tiles.push({
            cx: inputPoint.sx,
            cy: inputPoint.sy - tile * (0.5 + i * 0.4),
            hx: tile * 0.28,
            hy: tile * 0.16,
            color: itemColorRgba(item?.color),
        });
    }

    // storage containers: raised blocks, drawn a touch smaller and lifted up
    // the screen so they read as solid obstacles above the floor. When a
    // container holds stock, an item-colored marker sits on top of the block so
    // stored inventory is visible at a glance (one item per container for now).
    for (const container of topology.storage) {
        const p = projectIso(container.x, container.y, tile);
        const blockCy = p.sy - tile * 0.35;
        tiles.push({
            cx: p.sx,
            cy: blockCy,
            hx: tile * 0.8,
            hy: tile * 0.75,
            color: STORAGE_RGBA,
        });
        const stored = container.items ?? [];
        for (let i = 0; i < stored.length; i++) {
            tiles.push({
                cx: p.sx,
                cy: blockCy - tile * (0.55 + i * 0.4),
                hx: tile * 0.4,
                hy: tile * 0.24,
                color: itemColorRgba(stored[i]),
            });
        }
    }

    return tiles;
}

/** The per-robot view a frame carries into {@link buildRobotTiles}. */
export interface RobotView extends RobotFrame {
    readonly activity: string;
    readonly battery: number;
    /** The color of the carried item, if any. */
    readonly carrying?: string;
}

/** Robot activities that mean the robot is carrying an item toward a destination. */
const CARRYING_ACTIVITIES: ReadonlySet<string> = new Set([
    "toDropoff",
    "toStore",
]);

/**
 * Build the scene tiles for the robots, on top of the floor: each robot is a
 * diamond in its stable palette color (dark grey when dead), a carried-item
 * marker for both the fulfillment (`toDropoff`) and put-away (`toStore`) flows,
 * and a battery bar hovering above whose fill length + color track its charge.
 * Pure so the geometry is unit-testable without a WebGPU device.
 *
 * @param robots the interpolated robot frames with activity + battery
 * @param tile the half-width of a tile in screen units
 * @returns scene tiles: body, optional carried marker, and battery bar per robot
 */
export function buildRobotTiles(
    robots: readonly RobotView[],
    tile: number,
): SceneTile[] {
    const tiles: SceneTile[] = [];
    for (const robot of robots) {
        const p = projectIso(robot.x, robot.y, tile);
        const dead = robot.activity === "dead";
        const body = dead
            ? DEAD_ROBOT_RGBA
            : (ROBOT_RGBA[robot.id % ROBOT_RGBA.length] ?? FALLBACK_ITEM_RGBA);
        tiles.push({
            cx: p.sx,
            cy: p.sy,
            hx: tile * 0.9,
            hy: tile * 0.55,
            color: body,
        });

        // carried-item marker: a small dot on the robot for either flow. A white
        // dot still signals "carrying" when the item color is unknown.
        if (CARRYING_ACTIVITIES.has(robot.activity)) {
            tiles.push({
                cx: p.sx,
                cy: p.sy - tile * 0.15,
                hx: tile * 0.3,
                hy: tile * 0.18,
                color:
                    robot.carrying === undefined
                        ? [1, 1, 1, 1]
                        : itemColorRgba(robot.carrying),
            });
        }

        // battery bar: a dim full-width track with a fill proportional to charge,
        // floating just above the robot. Dead robots (battery 0) show an empty
        // track — the depleted state made obvious.
        const barHalfW = tile * 0.5;
        const barHalfH = tile * 0.08;
        const barCy = p.sy - tile * 0.7;
        tiles.push({
            cx: p.sx,
            cy: barCy,
            hx: barHalfW,
            hy: barHalfH,
            color: BATTERY_TRACK_RGBA,
        });
        const fill = clamp01(robot.battery / 100);
        if (fill > 0) {
            const fillHalfW = barHalfW * fill;
            tiles.push({
                cx: p.sx - (barHalfW - fillHalfW),
                cy: barCy,
                hx: fillHalfW,
                hy: barHalfH,
                color: batteryFillRgba(robot.battery),
            });
        }
    }
    return tiles;
}
