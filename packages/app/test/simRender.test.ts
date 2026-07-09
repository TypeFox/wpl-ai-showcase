import { describe, expect, test } from "vitest";
import {
    interpolateRobots,
    projectIso,
    type RobotFrame,
} from "../src/renderer/src/sim/simRender";

const robots = (
    entries: readonly [number, number, number][],
): readonly RobotFrame[] => entries.map(([id, x, y]) => ({ id, x, y }));

describe("interpolateRobots", () => {
    test("returns the previous positions at t=0", () => {
        const prev = robots([[0, 0, 0]]);
        const next = robots([[0, 4, 2]]);
        const out = interpolateRobots(prev, next, 0);
        expect(out).toEqual([{ id: 0, x: 0, y: 0 }]);
    });

    test("returns the next positions at t=1", () => {
        const prev = robots([[0, 0, 0]]);
        const next = robots([[0, 4, 2]]);
        const out = interpolateRobots(prev, next, 1);
        expect(out).toEqual([{ id: 0, x: 4, y: 2 }]);
    });

    test("linearly blends positions at t=0.5", () => {
        const prev = robots([[0, 0, 0]]);
        const next = robots([[0, 4, 2]]);
        const out = interpolateRobots(prev, next, 0.5);
        expect(out).toEqual([{ id: 0, x: 2, y: 1 }]);
    });

    test("clamps the fraction into [0, 1]", () => {
        const prev = robots([[0, 0, 0]]);
        const next = robots([[0, 10, 0]]);
        expect(interpolateRobots(prev, next, -1)[0]?.x).toBe(0);
        expect(interpolateRobots(prev, next, 5)[0]?.x).toBe(10);
    });

    test("matches robots by id, not by array position", () => {
        const prev = robots([
            [0, 0, 0],
            [1, 8, 8],
        ]);
        const next = robots([
            [1, 8, 6],
            [0, 2, 0],
        ]);
        const out = interpolateRobots(prev, next, 0.5);
        const byId = new Map(out.map((r) => [r.id, r]));
        expect(byId.get(0)).toEqual({ id: 0, x: 1, y: 0 });
        expect(byId.get(1)).toEqual({ id: 1, x: 8, y: 7 });
    });

    test("falls back to next position when a robot is new (no prev match)", () => {
        const prev = robots([[0, 0, 0]]);
        const next = robots([
            [0, 2, 0],
            [1, 5, 5],
        ]);
        const out = interpolateRobots(prev, next, 0.5);
        const byId = new Map(out.map((r) => [r.id, r]));
        expect(byId.get(1)).toEqual({ id: 1, x: 5, y: 5 });
    });
});

describe("projectIso", () => {
    test("maps the grid origin to screen origin", () => {
        expect(projectIso(0, 0, 10)).toEqual({ sx: 0, sy: 0 });
    });

    test("projects a +x step down-right and a +y step down-left", () => {
        const tile = 10;
        const px = projectIso(1, 0, tile);
        const py = projectIso(0, 1, tile);
        // +x moves right and down; +y moves left and down (isometric diamond).
        expect(px.sx).toBeGreaterThan(0);
        expect(px.sy).toBeGreaterThan(0);
        expect(py.sx).toBeLessThan(0);
        expect(py.sy).toBeGreaterThan(0);
    });

    test("is linear in the tile size", () => {
        const a = projectIso(2, 3, 10);
        const b = projectIso(2, 3, 20);
        expect(b.sx).toBeCloseTo(a.sx * 2);
        expect(b.sy).toBeCloseTo(a.sy * 2);
    });
});
