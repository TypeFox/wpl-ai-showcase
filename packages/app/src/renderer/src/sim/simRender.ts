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
export interface GridCell {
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
export const ITEM_RGBA: Readonly<Record<string, Rgba>> = {
    red: [0.9, 0.3, 0.3, 1],
    green: [0.4, 0.85, 0.4, 1],
    blue: [0.35, 0.6, 0.95, 1],
    yellow: [0.95, 0.82, 0.3, 1],
};

/** A neutral grey used for unknown item colors and unstocked markers. */
const FALLBACK_ITEM_RGBA: Rgba = [0.7, 0.7, 0.7, 1];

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

/** The topology inputs {@link buildTopologyTiles} projects into scene tiles. */
export interface Topology {
    readonly inputSlot: GridCell;
    readonly dropoff: readonly GridCell[];
    readonly storage: readonly { readonly x: number; readonly y: number }[];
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

    // storage containers: raised blocks, drawn a touch smaller and lifted up
    // the screen so they read as solid obstacles above the floor.
    for (const container of topology.storage) {
        const p = projectIso(container.x, container.y, tile);
        tiles.push({
            cx: p.sx,
            cy: p.sy - tile * 0.35,
            hx: tile * 0.8,
            hy: tile * 0.75,
            color: STORAGE_RGBA,
        });
    }

    return tiles;
}
