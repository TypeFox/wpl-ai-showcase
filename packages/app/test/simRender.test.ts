import { describe, expect, test } from "vitest";
import {
    batteryFillRgba,
    buildPathableTiles,
    buildRobotTiles,
    buildTopologyTiles,
    interpolateRobots,
    itemColorRgba,
    projectIso,
    type RobotFrame,
    type RobotView,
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
        chargers: [{ x: 4, y: 6 }],
        inbound: [{ color: "red" }, { color: "blue" }],
    };

    test("emits one tile per input/dropoff/charger cell, inbound item, and storage block", () => {
        const tiles = buildTopologyTiles(topology, 10);
        // 1 input + 2 dropoff + 1 charger + 2 inbound + 1 storage = 7.
        expect(tiles).toHaveLength(7);
    });

    test("places floor markings before storage blocks (painter order)", () => {
        const tiles = buildTopologyTiles(topology, 10);
        // the input slot's screen center matches its projected cell.
        const input = projectIso(2, 0, 10);
        expect(tiles[0]?.cx).toBeCloseTo(input.sx);
        expect(tiles[0]?.cy).toBeCloseTo(input.sy);
        // the last tile is the storage block, lifted up the screen and narrower.
        const storage = tiles[tiles.length - 1];
        const storageCell = projectIso(3, 3, 10);
        expect(storage?.cx).toBeCloseTo(storageCell.sx);
        expect(storage?.cy).toBeLessThan(storageCell.sy);
        expect(storage?.hx).toBeLessThan(10);
    });

    test("input slot and dropoff use distinct colors", () => {
        const tiles = buildTopologyTiles(topology, 10);
        expect(tiles[0]?.color).not.toEqual(tiles[1]?.color);
    });

    test("draws each charger at its projected cell with its own color", () => {
        const tiles = buildTopologyTiles(topology, 10);
        const chargerCell = projectIso(4, 6, 10);
        const charger = tiles.find(
            (t) =>
                Math.abs(t.cx - chargerCell.sx) < 1e-6 &&
                Math.abs(t.cy - chargerCell.sy) < 1e-6,
        );
        expect(charger).toBeDefined();
        // distinct from the input-slot and dropoff floor colors.
        expect(charger?.color).not.toEqual(tiles[0]?.color);
        expect(charger?.color).not.toEqual(tiles[1]?.color);
    });

    test("stacks inbound items above the input slot, oldest lowest, tinted by color", () => {
        const tiles = buildTopologyTiles(topology, 10);
        const input = projectIso(2, 0, 10);
        // the two inbound markers sit above the input slot (smaller sy) ...
        const inbound = tiles.filter(
            (t) =>
                Math.abs(t.cx - input.sx) < 1e-6 &&
                t.cy < input.sy &&
                t.hx < 10,
        );
        expect(inbound).toHaveLength(2);
        // ... and the later item is stacked higher (smaller sy) than the first.
        expect(inbound[1]!.cy).toBeLessThan(inbound[0]!.cy);
        // first inbound item is red, tinted like the item palette.
        expect(inbound[0]?.color).toEqual(itemColorRgba("red"));
    });

    test("draws a stored-item marker on a stocked container, tinted by item color", () => {
        const stocked = {
            ...topology,
            storage: [{ x: 3, y: 3, items: ["green"] }],
        };
        const tiles = buildTopologyTiles(stocked, 10);
        const cell = projectIso(3, 3, 10);
        // the marker sits on top of the container block (same column, higher up).
        const marker = tiles.find(
            (t) =>
                Math.abs(t.cx - cell.sx) < 1e-6 &&
                t.color === itemColorRgba("green"),
        );
        expect(marker).toBeDefined();
        expect(marker!.cy).toBeLessThan(cell.sy - 10 * 0.35);
    });

    test("scales tile geometry linearly with the tile size", () => {
        const a = buildTopologyTiles(topology, 10);
        const b = buildTopologyTiles(topology, 20);
        expect(b[0]?.cx).toBeCloseTo((a[0]?.cx ?? 0) * 2);
        expect(b[0]?.hx).toBeCloseTo((a[0]?.hx ?? 0) * 2);
    });
});

describe("buildPathableTiles", () => {
    test("emits one tile per grid cell when nothing is blocked", () => {
        const tiles = buildPathableTiles({ width: 3, height: 2 }, [], 10);
        expect(tiles).toHaveLength(6);
    });

    test("excludes cells occupied by storage containers", () => {
        const tiles = buildPathableTiles(
            { width: 3, height: 2 },
            [
                { x: 1, y: 0 },
                { x: 2, y: 1 },
            ],
            10,
        );
        // 6 cells minus 2 blocked = 4 pathable.
        expect(tiles).toHaveLength(4);
        // no pathable tile sits at a blocked cell's projected center.
        const blocked = projectIso(1, 0, 10);
        const onBlocked = tiles.find(
            (t) =>
                Math.abs(t.cx - blocked.sx) < 1e-6 &&
                Math.abs(t.cy - blocked.sy) < 1e-6,
        );
        expect(onBlocked).toBeUndefined();
    });

    test("places each pathable diamond at its projected cell, inset within it", () => {
        const tiles = buildPathableTiles({ width: 2, height: 2 }, [], 10);
        const origin = tiles.find(
            (t) => Math.abs(t.cx) < 1e-6 && Math.abs(t.cy) < 1e-6,
        );
        expect(origin).toBeDefined();
        // inset: narrower than a full cell (half-width < tile) so the darker
        // footprint shows through as thin gaps between tiles.
        expect(origin!.hx).toBeLessThan(10);
        expect(origin!.hx).toBeGreaterThan(0);
    });

    test("uses a single subtle color for every pathable cell", () => {
        const tiles = buildPathableTiles({ width: 3, height: 3 }, [], 10);
        const first = tiles[0]!.color;
        for (const t of tiles) {
            expect(t.color).toEqual(first);
        }
    });

    test("scales tile geometry linearly with the tile size", () => {
        const a = buildPathableTiles({ width: 2, height: 2 }, [], 10);
        const b = buildPathableTiles({ width: 2, height: 2 }, [], 20);
        expect(b[0]?.cx).toBeCloseTo((a[0]?.cx ?? 0) * 2);
        expect(b[0]?.hx).toBeCloseTo((a[0]?.hx ?? 0) * 2);
    });
});

describe("batteryFillRgba", () => {
    test("is green when healthy, amber mid, red when critically low", () => {
        const high = batteryFillRgba(90);
        const mid = batteryFillRgba(45);
        const low = batteryFillRgba(10);
        // green: green channel dominates.
        expect(high[1]).toBeGreaterThan(high[0]);
        // red: red channel dominates.
        expect(low[0]).toBeGreaterThan(low[1]);
        // the three levels are visually distinct.
        expect(high).not.toEqual(mid);
        expect(mid).not.toEqual(low);
    });

    test("clamps out-of-range charge into the healthy/empty ends", () => {
        expect(batteryFillRgba(150)).toEqual(batteryFillRgba(100));
        expect(batteryFillRgba(-5)).toEqual(batteryFillRgba(0));
    });
});

describe("buildRobotTiles", () => {
    const view = (over: Partial<RobotView>): RobotView => ({
        id: 0,
        x: 1,
        y: 1,
        activity: "idle",
        battery: 100,
        ...over,
    });

    test("draws a body + battery track + battery fill for a healthy idle robot", () => {
        const tiles = buildRobotTiles([view({})], 10);
        // body, track, fill = 3 (no carried marker when idle).
        expect(tiles).toHaveLength(3);
    });

    test("omits the battery fill when the robot is dead (battery 0)", () => {
        const tiles = buildRobotTiles(
            [view({ activity: "dead", battery: 0 })],
            10,
        );
        // body + empty track only (no fill).
        expect(tiles).toHaveLength(2);
    });

    test("tints a dead robot's body distinctly from a live robot's", () => {
        const live = buildRobotTiles([view({ id: 0 })], 10)[0];
        const dead = buildRobotTiles(
            [view({ id: 0, activity: "dead", battery: 0 })],
            10,
        )[0];
        expect(dead?.color).not.toEqual(live?.color);
    });

    test("draws a carried-item marker for both toDropoff and toStore", () => {
        for (const activity of ["toDropoff", "toStore"]) {
            const tiles = buildRobotTiles(
                [view({ activity, carrying: "green" })],
                10,
            );
            // body + marker + track + fill = 4.
            expect(tiles).toHaveLength(4);
            const marker = tiles[1];
            expect(marker?.color).toEqual(itemColorRgba("green"));
        }
    });

    test("battery fill width is proportional to charge", () => {
        const full = buildRobotTiles([view({ battery: 100 })], 10);
        const half = buildRobotTiles([view({ battery: 50 })], 10);
        // the fill is the last tile for a live robot.
        const fullFill = full[full.length - 1];
        const halfFill = half[half.length - 1];
        expect(halfFill?.hx).toBeCloseTo((fullFill?.hx ?? 0) / 2);
    });
});
