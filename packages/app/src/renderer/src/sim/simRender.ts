// pure render-side math for the walking-skeleton sim. The harness reports the
// true state on a discrete tick grid (ADR-0007); this module interpolates
// between two successive tick snapshots for smooth motion and describes the
// scene as 3D boxes in grid/world space. The WebGPU layer turns each box into a
// shaded cuboid under a fixed orthographic isometric camera (ADR-0007). It is
// deliberately DOM-free so the geometry is directly unit-testable without a
// canvas or WebGPU device.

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
 * A single axis-aligned box to draw in world space. `cx`/`cy` are the box
 * center on the ground plane in grid-cell units (fractional allowed for
 * interpolated robots); `hx`/`hy` are its half-extents on that plane, again in
 * cell units. `base` is the height of the box's underside above the ground and
 * `height` its vertical extent, both in cell units. A flat floor marking is a
 * box with `height` near zero; a robot or storage container is a real cuboid.
 * The WebGPU layer expands each box into a shaded cube.
 */
export interface SceneBox {
    readonly cx: number;
    readonly cy: number;
    readonly hx: number;
    readonly hy: number;
    /** Height of the box underside above the ground plane, in cell units. */
    readonly base: number;
    /** Vertical extent of the box, in cell units. */
    readonly height: number;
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
 * isometric diamond: +x goes down-right, +y goes down-left. This mirrors the
 * ground-plane projection the WebGPU camera applies, and drives the HTML
 * rule-label overlay so labels track the drawn robots (ADR-0007).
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

/**
 * The screen placement of the scene: the tile half-width and the pixel offset
 * that centers the isometric grid in the canvas. The HTML rule-label overlay
 * derives positions from this transform so labels stay pixel-aligned with the
 * WebGPU render. Coordinates are in the same pixel space as the canvas backing
 * store the transform was computed for.
 */
export interface SceneTransform {
    /** Tile half-width in pixels (same units as {@link projectIso}). */
    readonly tile: number;
    /** Pixel offset added to every projected point to center the grid. */
    readonly offsetX: number;
    readonly offsetY: number;
}

/** Grid dimensions needed to place the scene (mirrors the wire `GridDims`). */
interface SceneGrid {
    readonly width: number;
    readonly height: number;
}

/**
 * Compute the scene transform that fits the whole isometric grid into a canvas
 * of the given pixel size and centers it. This is the single source of the
 * tile-size + centering math, so the debug overlay can place HTML labels exactly
 * over the robots the renderer draws. The WebGPU camera consumes the same tile
 * size (see {@link computeIsoCamera}) so the 3D render and the overlay align.
 *
 * @param grid the grid dimensions
 * @param width the target canvas width in pixels
 * @param height the target canvas height in pixels
 * @returns the tile half-width and centering offset for that canvas
 */
export function computeSceneTransform(
    grid: SceneGrid,
    width: number,
    height: number,
): SceneTransform {
    const isoWidth = grid.width + grid.height || 1;
    const tile = Math.max(2, Math.floor((width * 0.9) / isoWidth));
    const center = projectIso(grid.width / 2, grid.height / 2, tile);
    return {
        tile,
        offsetX: width / 2 - center.sx,
        offsetY: height / 2 - center.sy,
    };
}

/**
 * A column-major 4x4 matrix (16 floats), the layout WGSL `mat4x4<f32>` expects
 * when uploaded via a uniform buffer.
 */
type Mat4 = readonly number[];

/**
 * The camera the WebGPU renderer uploads: a single view-projection matrix that
 * maps world space (grid cells on the ground, height up in +z) to clip space
 * under a fixed orthographic isometric view, plus the normalized light
 * direction the shader uses to shade cube faces.
 */
export interface IsoCamera {
    /** Column-major world -> clip view-projection matrix. */
    readonly viewProj: Mat4;
    /** Normalized light direction in world space (points from the light). */
    readonly light: readonly [number, number, number];
}

/**
 * Build the orthographic isometric camera for a canvas. World space places grid
 * cell (x, y) on the ground plane and box height along +z (up). The camera
 * keeps the classic 2:1 isometric look of the old 2D projection — a +x step
 * goes down-right, a +y step down-left, and a unit of height lifts a box up the
 * screen — but now as a true 3D orthographic projection so cuboids show three
 * shaded faces and occlude one another via a depth buffer.
 *
 * The horizontal scale reuses {@link computeSceneTransform}'s tile size so the
 * ground footprint matches the HTML label overlay pixel-for-pixel. Depth is
 * mapped to clip z in [0, 1] with the far plane generous enough for the tallest
 * stacks; nearer geometry (larger world x+y, or greater height) wins the depth
 * test so front boxes occlude those behind.
 *
 * @param grid the grid dimensions (drives centering + depth range)
 * @param width canvas backing width in pixels
 * @param height canvas backing height in pixels
 * @returns the world->clip matrix and light direction for the shader
 */
export function computeIsoCamera(
    grid: SceneGrid,
    width: number,
    height: number,
): IsoCamera {
    const transform = computeSceneTransform(grid, width, height);
    const tile = transform.tile;

    // pixel -> clip scale (WebGPU clip space is [-1, 1]; +y is up in clip, so
    // screen-down maps to clip-down via the negative sign on the y rows).
    const sx = 2 / width;
    const sy = 2 / height;

    // screen-space offset (in pixels) that centers the grid, matching the 2D
    // transform so the overlay lines up.
    const ox = transform.offsetX;
    const oy = transform.offsetY;

    // one world unit of height lifts a box up the screen by this many pixels.
    // half a tile per cell reads as the same slope as the 2:1 iso ground, so
    // cube side faces meet the ground diamond cleanly.
    const zLift = tile;

    // depth: order boxes front-to-back by (worldX + worldY + height). Normalize
    // into [0, 1] over the grid's diagonal plus headroom for the tallest stack.
    // geometry also reaches behind the origin (the footprint slab extends to
    // (-1, -1) and sits below the ground, cells span ±0.5 around their center),
    // so shift depth by a back margin; without it the grid's top corner lands
    // on or past the far plane and is clipped.
    const depthBackMargin = 4;
    const depthSpan = grid.width + grid.height + 8 + depthBackMargin;
    const dz = 1 / depthSpan;

    // screen position for a world point (wx, wy, wz):
    //   screenX = (wx - wy) * tile + ox
    //   screenY = (wx + wy) * (tile / 2) - wz * zLift + oy
    // clipX = screenX * sx - 1
    // clipY = 1 - screenY * sy   (flip: screen-down is clip-down)
    // clipZ = (wx + wy + wz) * dz  (front geometry -> larger z, wins depthCompare 'greater'... we use 'less', so invert)
    //
    // We want nearer (front, taller) geometry to occlude. With depthCompare
    // "less" the smaller clipZ wins, so map front geometry to smaller z by
    // subtracting from 1.
    const half = tile / 2;

    // column-major 4x4. Rows shown as comments for clarity.
    // clipX = sx*tile*wx  - sx*tile*wy  + 0*wz  + (sx*ox - 1)
    // clipY = -sy*half*wx - sy*half*wy  + sy*zLift*wz + (1 - sy*oy)
    // clipZ = -dz*wx      - dz*wy       - dz*wz + (1 - dz*margin)
    // clipW = 1
    const m00 = sx * tile;
    const m10 = -sx * tile;
    const m30 = sx * ox - 1;

    const m01 = -sy * half;
    const m11 = -sy * half;
    const m21 = sy * zLift;
    const m31 = 1 - sy * oy;

    const m02 = -dz;
    const m12 = -dz;
    const m22 = -dz;
    const m32 = 1 - dz * depthBackMargin;

    // column-major: [col0(x,y,z,w), col1, col2, col3]
    const viewProj: number[] = [
        m00,
        m01,
        m02,
        0, // column 0 (multiplies wx)
        m10,
        m11,
        m12,
        0, // column 1 (multiplies wy)
        0,
        m21,
        m22,
        0, // column 2 (multiplies wz)
        m30,
        m31,
        m32,
        1, // column 3 (translation)
    ];

    // light from the upper-left-front so the top face is brightest, the
    // down-right (+x) face is mid, and the down-left (+y) face is darkest —
    // the classic three-tone isometric read.
    const light = normalize3(-0.5, -0.4, 1);

    return { viewProj, light };
}

/** Normalize a 3-vector; returns +z if given the zero vector. */
function normalize3(
    x: number,
    y: number,
    z: number,
): readonly [number, number, number] {
    const len = Math.hypot(x, y, z);
    if (len === 0) {
        return [0, 0, 1];
    }
    return [x / len, y / len, z / len];
}

/** A robot's screen-space label anchor (debug overlay). */
export interface RobotLabelPoint {
    readonly id: number;
    /** Pixel x/y of the anchor above the robot, in the transform's pixel space. */
    readonly sx: number;
    readonly sy: number;
    /** The rule label to show, verbatim from the wire snapshot. */
    readonly rule: string;
}

/**
 * Project each robot to the screen point where its debug rule-label should be
 * anchored (just above the body), reusing the scene transform so labels track
 * the drawn robots exactly. Robots without a `rule` are skipped. Pure, so the
 * overlay placement is unit-testable without a DOM.
 *
 * @param robots the interpolated robot views (only `id`/`x`/`y` are used here)
 * @param rulesById the current rule label per robot id (undefined entries skip)
 * @param transform the scene transform the canvas was drawn with
 * @returns one anchor per robot that has a rule label
 */
export function projectRobotLabels(
    robots: readonly RobotFrame[],
    rulesById: ReadonlyMap<number, string | undefined>,
    transform: SceneTransform,
): RobotLabelPoint[] {
    const points: RobotLabelPoint[] = [];
    for (const robot of robots) {
        const rule = rulesById.get(robot.id);
        if (rule === undefined) {
            continue;
        }
        const p = projectIso(robot.x, robot.y, transform.tile);
        points.push({
            id: robot.id,
            sx: p.sx + transform.offsetX,
            // lift the label above the body + battery bar (~0.9 tiles up).
            sy: p.sy + transform.offsetY - transform.tile * 0.9,
            rule,
        });
    }
    return points;
}

/** Floor-marking color for the fixed input/pickup slot (top of the grid). */
const INPUT_SLOT_RGBA: Rgba = [0.25, 0.55, 0.45, 1];
/** Floor-marking color for the fixed dropoff zone band (bottom of the grid). */
const DROPOFF_RGBA: Rgba = [0.5, 0.35, 0.2, 1];
/** Fill color for an impassable storage container block. */
const STORAGE_RGBA: Rgba = [0.34, 0.36, 0.44, 1];

/**
 * The scene's dominant dark background/floor tone (mirrors the grid-footprint
 * backing in {@link buildFootprintBox}). Used as the inner-quad color of an
 * order's faked outline so the colored frame reads as hollow against the scene.
 */
const BACKDROP_RGBA: Rgba = [0.16, 0.18, 0.24, 1];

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

/**
 * Tiny vertical extent (in cell units) for a "flat" floor marking. Kept just
 * above zero so a marking reads as a slab sitting on the ground rather than a
 * degenerate zero-height face that would z-fight with the footprint.
 */
const FLOOR_HEIGHT = 0.04;

/** Height (in cells) of a storage container block: a solid, obvious obstacle. */
const STORAGE_BLOCK_HEIGHT = 0.7;
/** Height (in cells) of a robot body cuboid. */
const ROBOT_BODY_HEIGHT = 0.4;

/** The topology inputs {@link buildTopologyBoxes} projects into scene boxes. */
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
    /**
     * Pending fulfillment orders, oldest first (by order id). Rendered as a
     * hollow (outlined) stack near the dropoff zone by {@link buildOrderBoxes} —
     * presence only, so only the color and claimed flag are needed here.
     */
    readonly orders: readonly {
        readonly color: string;
        readonly claimed: boolean;
    }[];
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
 * Grid dimensions for {@link buildPathableBoxes} (mirrors the wire `GridDims`,
 * kept local so this module stays DOM- and protocol-free).
 */
export interface PathableGrid {
    readonly width: number;
    readonly height: number;
}

/**
 * The grid footprint: one large flat slab spanning the whole grid, a dim
 * backing the pathable cells and topology sit on top of. Centered on the grid,
 * sized to cover every cell.
 *
 * @param grid the grid dimensions
 * @returns a single ground slab box
 */
export function buildFootprintBox(grid: PathableGrid): SceneBox {
    return {
        cx: (grid.width - 1) / 2,
        cy: (grid.height - 1) / 2,
        hx: grid.width / 2 + 0.5,
        hy: grid.height / 2 + 0.5,
        base: -FLOOR_HEIGHT,
        height: FLOOR_HEIGHT,
        color: BACKDROP_RGBA,
    };
}

/**
 * Project every pathable (walkable) grid cell into a subtle floor slab. A cell
 * is pathable when no storage container occupies it — storage blocks are the
 * impassable obstacles A* routes around, so every other cell is traversable,
 * including the input/dropoff/charger markings drawn on top. Each slab is inset
 * ({@link PATHABLE_INSET}) so the darker footprint shows through as thin gaps,
 * letting an observer read the set of routes as separated units. Pure so the
 * geometry is unit-testable without a canvas.
 *
 * @param grid the grid dimensions
 * @param storage the storage containers (the impassable cells to exclude)
 * @returns one subtle floor slab per pathable cell
 */
export function buildPathableBoxes(
    grid: PathableGrid,
    storage: readonly { readonly x: number; readonly y: number }[],
): SceneBox[] {
    const blocked = new Set<string>();
    for (const cell of storage) {
        blocked.add(`${cell.x},${cell.y}`);
    }

    const boxes: SceneBox[] = [];
    for (let y = 0; y < grid.height; y++) {
        for (let x = 0; x < grid.width; x++) {
            if (blocked.has(`${x},${y}`)) {
                continue;
            }
            boxes.push({
                cx: x,
                cy: y,
                hx: 0.5 * PATHABLE_INSET,
                hy: 0.5 * PATHABLE_INSET,
                base: 0,
                height: FLOOR_HEIGHT,
                color: PATHABLE_RGBA,
            });
        }
    }
    return boxes;
}

/**
 * Project the fixed I/O topology into scene boxes in draw order: the input slot
 * and each dropoff cell as flat floor slabs, chargers as slightly-inset slabs,
 * the inbound queue as a rising stack of small item cubes over the input slot,
 * and the storage containers as raised solid blocks (the obstacles A* routes
 * around) with any stored item stacked as cubes on top. All geometry is derived
 * here so it is unit-testable without a canvas.
 *
 * @param topology the fixed input slot, dropoff cells, chargers, inbound, storage
 * @returns scene boxes, floor markings before raised blocks
 */
export function buildTopologyBoxes(topology: Topology): SceneBox[] {
    const boxes: SceneBox[] = [];

    // input slot + dropoff cells: flat floor slabs filling a cell.
    boxes.push({
        cx: topology.inputSlot.x,
        cy: topology.inputSlot.y,
        hx: 0.5,
        hy: 0.5,
        base: 0,
        height: FLOOR_HEIGHT,
        color: INPUT_SLOT_RGBA,
    });
    for (const cell of topology.dropoff) {
        boxes.push({
            cx: cell.x,
            cy: cell.y,
            hx: 0.5,
            hy: 0.5,
            base: 0,
            height: FLOOR_HEIGHT,
            color: DROPOFF_RGBA,
        });
    }

    // charger cells: flat slabs a touch smaller than the cell so a robot sitting
    // on one (drawn later, taller) still reads over the marking.
    for (const charger of topology.chargers) {
        boxes.push({
            cx: charger.x,
            cy: charger.y,
            hx: 0.5 * 0.85,
            hy: 0.5 * 0.85,
            base: 0,
            height: FLOOR_HEIGHT,
            color: CHARGER_RGBA,
        });
    }

    // inbound queue: a vertical stack of small item cubes rising above the input
    // slot, oldest at the bottom, so a growing put-away backlog is visible right
    // where items arrive.
    for (let i = 0; i < topology.inbound.length; i++) {
        const item = topology.inbound[i];
        boxes.push({
            cx: topology.inputSlot.x,
            cy: topology.inputSlot.y,
            hx: 0.16,
            hy: 0.16,
            base: 0.1 + i * 0.3,
            height: 0.24,
            color: itemColorRgba(item?.color),
        });
    }

    // storage containers: raised solid blocks. When a container holds stock, an
    // item-colored cube sits on top of the block so stored inventory is visible.
    for (const container of topology.storage) {
        boxes.push({
            cx: container.x,
            cy: container.y,
            hx: 0.42,
            hy: 0.42,
            base: 0,
            height: STORAGE_BLOCK_HEIGHT,
            color: STORAGE_RGBA,
        });
        const stored = container.items ?? [];
        for (let i = 0; i < stored.length; i++) {
            boxes.push({
                cx: container.x,
                cy: container.y,
                hx: 0.24,
                hy: 0.24,
                base: STORAGE_BLOCK_HEIGHT + 0.05 + i * 0.32,
                height: 0.26,
                color: itemColorRgba(stored[i]),
            });
        }
    }

    return boxes;
}

/**
 * Maximum pending orders drawn in the stack. Beyond this the oldest
 * {@link ORDERS_CAP} are kept (at the bottom) and an overflow indicator marks
 * the rest. Named so it stays tunable next to the inbound-stack conventions.
 */
const ORDERS_CAP = 8;
/** Vertical spacing (in cells) between successive order markers in the stack. */
const ORDERS_STACK_SPACING = 0.3;
/** Height (in cells) of the first order marker above the dropoff floor. */
const ORDERS_STACK_BASE = 0.2;
/** Item-colored half-extent of an order marker cube, in cells. */
const ORDER_MARKER_HALF = 0.24;
/** Vertical extent of an unclaimed order marker cube, in cells. */
const ORDER_UNCLAIMED_HEIGHT = 0.26;
/**
 * Vertical extent of a claimed order marker. A claimed order draws as a shorter,
 * flatter puck than the tall unclaimed cube, so a robot having picked it up reads
 * as "settling toward done" without needing a hollow-outline trick that a solid
 * cube can't show.
 */
const ORDER_CLAIMED_HEIGHT = 0.1;
/** Dim neutral tone for the three overflow dot-cubes (reads as "and more"). */
const ORDER_OVERFLOW_RGBA: Rgba = [0.5, 0.5, 0.55, 1];
/** Half-extent (in cells) of each overflow dot-cube. */
const ORDER_OVERFLOW_DOT_HALF = 0.08;
/** Horizontal spacing (in cells) between the three overflow dots. */
const ORDER_OVERFLOW_DOT_SPACING = 0.28;

/**
 * Build the scene boxes for the pending-order stack: a vertical column of
 * item-colored marker cubes anchored at the dropoff centroid, rising upward with
 * the oldest at the bottom. An unclaimed order is a tall cube; a claimed order is
 * a shorter, flatter puck, so a robot having picked it up reads as "settling
 * toward done". At most {@link ORDERS_CAP} markers draw (the oldest); if more
 * orders exist, three dim overflow dots sit above the stack. When the dropoff
 * zone is empty no centroid exists, so nothing is emitted (avoids NaN).
 *
 * @param topology the topology, whose `dropoff` cells anchor the stack and whose
 *   `orders` supply the markers (oldest first)
 * @returns scene boxes for the order stack, empty when dropoff or orders is empty
 */
export function buildOrderBoxes(topology: Topology): SceneBox[] {
    // empty-dropoff guard: no cells means no centroid; dividing by zero would
    // push NaN positions into the geometry, so emit nothing.
    if (topology.dropoff.length === 0) {
        return [];
    }

    // anchor at the centroid (mean) of the dropoff cells.
    let sumX = 0;
    let sumY = 0;
    for (const cell of topology.dropoff) {
        sumX += cell.x;
        sumY += cell.y;
    }
    const ax = sumX / topology.dropoff.length;
    const ay = sumY / topology.dropoff.length;

    const boxes: SceneBox[] = [];

    // keep only the oldest ORDERS_CAP (orders arrive oldest-first) so a backlog
    // stays bounded; the overflow is signaled separately below.
    const shown = topology.orders.slice(0, ORDERS_CAP);
    for (let i = 0; i < shown.length; i++) {
        const order = shown[i]!;
        const base = ORDERS_STACK_BASE + i * ORDERS_STACK_SPACING;
        const height = order.claimed
            ? ORDER_CLAIMED_HEIGHT
            : ORDER_UNCLAIMED_HEIGHT;
        boxes.push({
            cx: ax,
            cy: ay,
            hx: ORDER_MARKER_HALF,
            hy: ORDER_MARKER_HALF,
            base,
            height,
            color: itemColorRgba(order.color),
        });
    }

    // overflow indicator: three dim dots in a row above the capped stack, a
    // text-free "and more below". Only when the backlog exceeds the cap.
    if (topology.orders.length > ORDERS_CAP) {
        const base = ORDERS_STACK_BASE + ORDERS_CAP * ORDERS_STACK_SPACING;
        for (let d = -1; d <= 1; d++) {
            boxes.push({
                cx: ax + d * ORDER_OVERFLOW_DOT_SPACING,
                cy: ay,
                hx: ORDER_OVERFLOW_DOT_HALF,
                hy: ORDER_OVERFLOW_DOT_HALF,
                base,
                height: ORDER_OVERFLOW_DOT_HALF * 2,
                color: ORDER_OVERFLOW_RGBA,
            });
        }
    }

    return boxes;
}

/** The per-robot view a frame carries into {@link buildRobotBoxes}. */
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
 * Build the scene boxes for the robots, on top of the floor: each robot is a
 * cuboid body in its stable palette color (dark grey when dead), a carried-item
 * cube for both the fulfillment (`toDropoff`) and put-away (`toStore`) flows,
 * and a battery bar hovering above whose fill length + color track its charge.
 * Pure so the geometry is unit-testable without a WebGPU device.
 *
 * @param robots the interpolated robot frames with activity + battery
 * @returns scene boxes: body, optional carried cube, and battery bar per robot
 */
export function buildRobotBoxes(robots: readonly RobotView[]): SceneBox[] {
    const boxes: SceneBox[] = [];
    for (const robot of robots) {
        const dead = robot.activity === "dead";
        const body = dead
            ? DEAD_ROBOT_RGBA
            : (ROBOT_RGBA[robot.id % ROBOT_RGBA.length] ?? FALLBACK_ITEM_RGBA);
        boxes.push({
            cx: robot.x,
            cy: robot.y,
            hx: 0.4,
            hy: 0.4,
            base: 0,
            height: ROBOT_BODY_HEIGHT,
            color: body,
        });

        // carried-item cube: a small cube on top of the robot for either flow. A
        // white cube still signals "carrying" when the item color is unknown.
        if (CARRYING_ACTIVITIES.has(robot.activity)) {
            boxes.push({
                cx: robot.x,
                cy: robot.y,
                hx: 0.18,
                hy: 0.18,
                base: ROBOT_BODY_HEIGHT + 0.02,
                height: 0.2,
                color:
                    robot.carrying === undefined
                        ? [1, 1, 1, 1]
                        : itemColorRgba(robot.carrying),
            });
        }

        // battery bar: a dim full-width track with a fill proportional to charge,
        // floating just above the robot. Dead robots (battery 0) show an empty
        // track — the depleted state made obvious. Drawn as thin flat plates so
        // they read as a gauge, not a solid block.
        const barHalfW = 0.4;
        const barBase = ROBOT_BODY_HEIGHT + 0.35;
        boxes.push({
            cx: robot.x,
            cy: robot.y,
            hx: barHalfW,
            hy: 0.06,
            base: barBase,
            height: 0.06,
            color: BATTERY_TRACK_RGBA,
        });
        const fill = clamp01(robot.battery / 100);
        if (fill > 0) {
            const fillHalfW = barHalfW * fill;
            // anchor the fill at the track's -x end so it grows toward +x as the
            // charge rises (a shrinking gauge on the -x side reads as depletion).
            const shift = barHalfW - fillHalfW;
            boxes.push({
                cx: robot.x - shift,
                cy: robot.y,
                hx: fillHalfW,
                hy: 0.06,
                base: barBase + 0.01,
                height: 0.06,
                color: batteryFillRgba(robot.battery),
            });
        }
    }
    return boxes;
}
