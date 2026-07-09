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
