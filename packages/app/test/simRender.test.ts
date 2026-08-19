import { describe, expect, test } from "vitest";
import {
    batteryFillRgba,
    buildOrderTiles,
    buildPathableTiles,
    buildRobotTiles,
    buildTopologyTiles,
    computeSceneTransform,
    interpolateRobots,
    itemColorRgba,
    projectIso,
    projectRobotLabels,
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
        orders: [],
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

describe("buildOrderTiles", () => {
    // a base topology whose dropoff cells give the stack an anchor; orders are
    // overridden per test.
    const base = {
        inputSlot: { x: 2, y: 0 },
        dropoff: [
            { x: 0, y: 5 },
            { x: 2, y: 5 },
        ],
        storage: [],
        chargers: [],
        inbound: [],
        orders: [] as readonly { color: string; claimed: boolean }[],
    };

    const order = (color: string, claimed: boolean) => ({ color, claimed });

    test("emits nothing when the dropoff zone is empty (no NaN)", () => {
        const tiles = buildOrderTiles(
            { ...base, dropoff: [], orders: [order("red", false)] },
            10,
        );
        expect(tiles).toHaveLength(0);
    });

    test("emits nothing when there are no orders", () => {
        expect(buildOrderTiles(base, 10)).toHaveLength(0);
    });

    test("anchors the stack at the dropoff centroid", () => {
        const tiles = buildOrderTiles(
            { ...base, orders: [order("red", false)] },
            10,
        );
        // centroid of (0,5) and (2,5) is (1,5).
        const centroid = projectIso(1, 5, 10);
        // both quads share the anchor's x, sitting above it (smaller sy).
        expect(tiles[0]?.cx).toBeCloseTo(centroid.sx);
        expect(tiles[0]!.cy).toBeLessThan(centroid.sy);
    });

    test("emits two quads (outer + inner) per order, oldest lowest", () => {
        const tiles = buildOrderTiles(
            {
                ...base,
                orders: [order("red", false), order("blue", false)],
            },
            10,
        );
        // 2 orders * 2 quads = 4.
        expect(tiles).toHaveLength(4);
        // outer quad tinted by item color; inner quad is the backdrop tone.
        expect(tiles[0]?.color).toEqual(itemColorRgba("red"));
        expect(tiles[1]?.color).not.toEqual(itemColorRgba("red"));
        // inner quad shares the outer's center but is smaller.
        expect(tiles[1]?.cx).toBeCloseTo(tiles[0]!.cx);
        expect(tiles[1]?.cy).toBeCloseTo(tiles[0]!.cy);
        expect(tiles[1]!.hx).toBeLessThan(tiles[0]!.hx);
        // the second order stacks higher (smaller sy) than the first.
        expect(tiles[2]!.cy).toBeLessThan(tiles[0]!.cy);
    });

    test("a claimed order has a smaller inner hole than an unclaimed one", () => {
        const unclaimed = buildOrderTiles(
            { ...base, orders: [order("red", false)] },
            10,
        );
        const claimed = buildOrderTiles(
            { ...base, orders: [order("red", true)] },
            10,
        );
        // the inner (backdrop) quad is the second tile of each single order.
        expect(claimed[1]!.hx).toBeLessThan(unclaimed[1]!.hx);
        expect(claimed[1]!.hy).toBeLessThan(unclaimed[1]!.hy);
    });

    test("caps at the oldest 8 and adds three overflow dots when more exist", () => {
        const orders = Array.from({ length: 11 }, (_, i) =>
            order(i % 2 === 0 ? "red" : "blue", false),
        );
        const tiles = buildOrderTiles({ ...base, orders }, 10);
        // the three overflow dots are square (hx === hy) and share a color; the
        // outline quads are non-square markers.
        const dots = tiles.filter((t) => Math.abs(t.hx - t.hy) < 1e-9);
        expect(dots).toHaveLength(3);
        // 8 orders * 2 quads + 3 dots = 19 tiles total.
        expect(tiles).toHaveLength(8 * 2 + 3);
    });

    test("no overflow dots when orders exactly fill the cap", () => {
        const orders = Array.from({ length: 8 }, () => order("red", false));
        const tiles = buildOrderTiles({ ...base, orders }, 10);
        // 8 orders * 2 quads, no dots.
        expect(tiles).toHaveLength(16);
        const dots = tiles.filter((t) => Math.abs(t.hx - t.hy) < 1e-9);
        expect(dots).toHaveLength(0);
    });

    test("scales geometry linearly with the tile size", () => {
        const a = buildOrderTiles(
            { ...base, orders: [order("red", false)] },
            10,
        );
        const b = buildOrderTiles(
            { ...base, orders: [order("red", false)] },
            20,
        );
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

describe("computeSceneTransform", () => {
    test("centers the grid: the grid center projects to the canvas middle", () => {
        const grid = { width: 8, height: 6 };
        const t = computeSceneTransform(grid, 800, 600);
        const center = projectIso(grid.width / 2, grid.height / 2, t.tile);
        // the center cell, once offset, lands at the canvas midpoint.
        expect(center.sx + t.offsetX).toBeCloseTo(400);
        expect(center.sy + t.offsetY).toBeCloseTo(300);
    });

    test("tile size fits the whole iso width into 90% of the canvas", () => {
        const grid = { width: 10, height: 10 };
        const t = computeSceneTransform(grid, 1000, 800);
        // floor((width * 0.9) / (w + h)) = floor(900 / 20) = 45.
        expect(t.tile).toBe(45);
    });

    test("degenerate zero-size grid does not divide by zero", () => {
        const t = computeSceneTransform({ width: 0, height: 0 }, 400, 400);
        expect(Number.isFinite(t.tile)).toBe(true);
        expect(t.tile).toBeGreaterThanOrEqual(2);
    });
});

describe("projectRobotLabels", () => {
    const transform = { tile: 20, offsetX: 100, offsetY: 50 };

    test("anchors a label above each robot with a rule", () => {
        const frames: RobotFrame[] = [{ id: 0, x: 2, y: 3 }];
        const rules = new Map<number, string | undefined>([[0, 'rule "go"']]);
        const points = projectRobotLabels(frames, rules, transform);
        expect(points).toHaveLength(1);
        const p = projectIso(2, 3, transform.tile);
        expect(points[0]?.sx).toBeCloseTo(p.sx + transform.offsetX);
        // anchor lifts 0.9 tiles above the projected body.
        expect(points[0]?.sy).toBeCloseTo(
            p.sy + transform.offsetY - transform.tile * 0.9,
        );
        expect(points[0]?.rule).toBe('rule "go"');
    });

    test("skips robots with no rule label", () => {
        const frames: RobotFrame[] = [
            { id: 0, x: 0, y: 0 },
            { id: 1, x: 1, y: 1 },
        ];
        const rules = new Map<number, string | undefined>([
            [0, "default"],
            [1, undefined],
        ]);
        const points = projectRobotLabels(frames, rules, transform);
        expect(points.map((p) => p.id)).toEqual([0]);
    });
});
