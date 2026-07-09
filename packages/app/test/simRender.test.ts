import { describe, expect, test } from "vitest";
import {
    buildTopologyTiles,
    interpolateRobots,
    itemColorRgba,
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

describe("itemColorRgba", () => {
    test("maps each closed-palette color to an opaque rgba", () => {
        for (const name of ["red", "green", "blue", "yellow"]) {
            const [r, g, b, a] = itemColorRgba(name);
            expect(a).toBe(1);
            expect(Math.max(r, g, b)).toBeGreaterThan(0);
        }
    });

    test("falls back to a neutral grey for unknown or missing colors", () => {
        const unknown = itemColorRgba("chartreuse");
        const missing = itemColorRgba(undefined);
        expect(unknown).toEqual(missing);
        // grey: all channels equal.
        expect(unknown[0]).toBe(unknown[1]);
        expect(unknown[1]).toBe(unknown[2]);
    });
});

describe("buildTopologyTiles", () => {
    const topology = {
        inputSlot: { x: 2, y: 0 },
        dropoff: [
            { x: 0, y: 5 },
            { x: 1, y: 5 },
        ],
        storage: [{ x: 3, y: 3 }],
    };

    test("emits one tile per input/dropoff cell plus each storage block", () => {
        const tiles = buildTopologyTiles(topology, 10);
        // 1 input + 2 dropoff + 1 storage = 4.
        expect(tiles).toHaveLength(4);
    });

    test("places floor markings before storage blocks (painter order)", () => {
        const tiles = buildTopologyTiles(topology, 10);
        // the input slot's screen center matches its projected cell.
        const input = projectIso(2, 0, 10);
        expect(tiles[0]?.cx).toBeCloseTo(input.sx);
        expect(tiles[0]?.cy).toBeCloseTo(input.sy);
        // the last tile is the storage block, lifted up the screen and narrower.
        const storage = tiles[3];
        const storageCell = projectIso(3, 3, 10);
        expect(storage?.cx).toBeCloseTo(storageCell.sx);
        expect(storage?.cy).toBeLessThan(storageCell.sy);
        expect(storage?.hx).toBeLessThan(10);
    });

    test("input slot and dropoff use distinct colors", () => {
        const tiles = buildTopologyTiles(topology, 10);
        expect(tiles[0]?.color).not.toEqual(tiles[1]?.color);
    });

    test("scales tile geometry linearly with the tile size", () => {
        const a = buildTopologyTiles(topology, 10);
        const b = buildTopologyTiles(topology, 20);
        expect(b[0]?.cx).toBeCloseTo((a[0]?.cx ?? 0) * 2);
        expect(b[0]?.hx).toBeCloseTo((a[0]?.hx ?? 0) * 2);
    });
});
