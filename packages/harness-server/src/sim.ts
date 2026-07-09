// the quantized-grid tick engine (ADR-0007, ADR-0008). This is the pure,
// transport-free core of the walking-skeleton sim: a discrete ~256x256 grid on
// which N robots take exactly one action per tick. Robots evaluate SEQUENTIALLY
// in index order 0->7 and each move COMMITS before the next robot evaluates, so
// there are no claim races or move conflicts and the whole sim is deterministic
// given a seed (ADR-0009/0011). No DOM, no electron, no `ws` — the session wraps
// this in a timer and the renderer interpolates over the discrete snapshots.

/** The target robot count for the demo (ADR-0008: 8 robots, index order 0->7). */
export const ROBOT_COUNT = 8;

/** Default grid edge length — the ~256x256 quantized grid (ADR-0007). */
export const DEFAULT_GRID_SIZE = 256;

/** Grid dimensions in cells. */
export interface GridDims {
    readonly width: number;
    readonly height: number;
}

/** A single robot's discrete state at a tick boundary. */
export interface RobotState {
    /** Stable identity, equal to the robot's evaluation index (0->N-1). */
    readonly id: number;
    /** Cell column, 0 <= x < grid.width. */
    readonly x: number;
    /** Cell row, 0 <= y < grid.height. */
    readonly y: number;
}

/** An immutable snapshot of the discrete sim at a tick boundary. */
export interface SimSnapshot {
    readonly tick: number;
    readonly grid: GridDims;
    readonly robots: readonly RobotState[];
}

/** Construction options for {@link GridSim}. */
export interface GridSimOptions {
    readonly width?: number;
    readonly height?: number;
    readonly robotCount?: number;
    /** Seed for the deterministic PRNG driving the hardcoded wander behavior. */
    readonly seed?: number;
}

/** A robot with its mutable target, tracked internally between ticks. */
interface Robot {
    id: number;
    x: number;
    y: number;
    targetX: number;
    targetY: number;
}

/**
 * A tiny deterministic PRNG (mulberry32). Good enough to drive reproducible
 * wander targets for the walking skeleton; the real seeded input stream
 * (ADR-0011) lands with the order/battery slices.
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
 * The discrete grid simulation. Owns robot positions and drives them under a
 * hardcoded go-to-target-then-repick behavior. Callers advance the model with
 * {@link step} and read immutable frames with {@link snapshot}.
 */
export class GridSim {
    private readonly grid: GridDims;
    private readonly robots: Robot[];
    private readonly rng: () => number;
    private tickCount = 0;

    constructor(options: GridSimOptions = {}) {
        const width = options.width ?? DEFAULT_GRID_SIZE;
        const height = options.height ?? DEFAULT_GRID_SIZE;
        const robotCount = options.robotCount ?? ROBOT_COUNT;
        this.grid = { width, height };
        this.rng = mulberry32(options.seed ?? 1);

        // seed unique start cells deterministically, then give each robot an
        // initial wander target. Placing them on a coarse lattice near the
        // top-left guarantees distinct cells for the small robot counts we use.
        const occupied = new Set<string>();
        this.robots = [];
        for (let i = 0; i < robotCount; i += 1) {
            const { x, y } = this.pickFreeCell(occupied);
            occupied.add(cellKey(x, y));
            const target = this.pickFreeCell(occupied);
            this.robots.push({
                id: i,
                x,
                y,
                targetX: target.x,
                targetY: target.y,
            });
        }
    }

    /** @returns an immutable snapshot of the current discrete state. */
    snapshot(): SimSnapshot {
        return {
            tick: this.tickCount,
            grid: this.grid,
            robots: this.robots.map((r) => ({ id: r.id, x: r.x, y: r.y })),
        };
    }

    /**
     * Advance the model by one tick. Robots evaluate sequentially in index order
     * 0->N-1; each move commits before the next robot evaluates (ADR-0008), so
     * occupancy checks always see already-committed positions.
     *
     * @returns the snapshot after the tick
     */
    step(): SimSnapshot {
        for (const robot of this.robots) {
            // repick a fresh target once this robot reaches its current one.
            if (robot.x === robot.targetX && robot.y === robot.targetY) {
                const free = this.pickFreeCell(this.occupiedCells());
                robot.targetX = free.x;
                robot.targetY = free.y;
            }

            // step one cell toward the target along the axis with the larger gap
            // (Manhattan, one axis per tick). Robots are impassable: if the next
            // cell is taken, the robot waits this tick (blocked -> wait).
            const next = this.stepToward(robot);
            if (next !== undefined && !this.isOccupied(next.x, next.y)) {
                robot.x = next.x;
                robot.y = next.y;
            }
        }
        this.tickCount += 1;
        return this.snapshot();
    }

    /** @returns the set of cells currently occupied by any robot. */
    private occupiedCells(): Set<string> {
        const occupied = new Set<string>();
        for (const robot of this.robots) {
            occupied.add(cellKey(robot.x, robot.y));
        }
        return occupied;
    }

    /** @returns true when any robot currently occupies the given cell. */
    private isOccupied(x: number, y: number): boolean {
        for (const robot of this.robots) {
            if (robot.x === x && robot.y === y) {
                return true;
            }
        }
        return false;
    }

    /**
     * Compute the one-cell move that carries a robot toward its target, moving
     * along a single axis (the one with the larger remaining gap).
     *
     * @param robot the robot to advance
     * @returns the next cell, or undefined when already on target
     */
    private stepToward(robot: Robot): { x: number; y: number } | undefined {
        const dx = robot.targetX - robot.x;
        const dy = robot.targetY - robot.y;
        if (dx === 0 && dy === 0) {
            return undefined;
        }
        if (Math.abs(dx) >= Math.abs(dy)) {
            return { x: robot.x + Math.sign(dx), y: robot.y };
        }
        return { x: robot.x, y: robot.y + Math.sign(dy) };
    }

    /**
     * Pick a random unoccupied in-bounds cell using the deterministic PRNG.
     * Falls back to a linear scan if the random probe keeps hitting taken cells,
     * so it always returns a free cell when one exists.
     *
     * @param occupied cells to avoid
     * @returns a free cell
     */
    private pickFreeCell(occupied: Set<string>): { x: number; y: number } {
        for (let attempt = 0; attempt < 32; attempt += 1) {
            const x = Math.floor(this.rng() * this.grid.width);
            const y = Math.floor(this.rng() * this.grid.height);
            if (!occupied.has(cellKey(x, y))) {
                return { x, y };
            }
        }
        for (let y = 0; y < this.grid.height; y += 1) {
            for (let x = 0; x < this.grid.width; x += 1) {
                if (!occupied.has(cellKey(x, y))) {
                    return { x, y };
                }
            }
        }
        // grid is full; return origin (unreachable for our robot counts).
        return { x: 0, y: 0 };
    }
}

/** @returns a stable string key for a grid cell. */
function cellKey(x: number, y: number): string {
    return `${x},${y}`;
}
