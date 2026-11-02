import { describe, expect, test } from "vitest";
import {
    batteryFillRgba,
    buildFootprintBox,
    buildOrderBoxes,
    buildPathableBoxes,
    buildRobotBoxes,
    buildTopologyBoxes,
    computeIsoCamera,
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

describe("buildFootprintBox", () => {
    test("spans the whole grid, centered, as a flat slab on the ground", () => {
        const box = buildFootprintBox({ width: 8, height: 6 });
        // centered on the grid's cell span (cells 0..7 -> center 3.5).
        expect(box.cx).toBeCloseTo(3.5);
        expect(box.cy).toBeCloseTo(2.5);
        // wide enough to cover every cell (half-extent >= half the span).
        expect(box.hx).toBeGreaterThanOrEqual(4);
        expect(box.hy).toBeGreaterThanOrEqual(3);
        // a thin slab that sits at/under the ground plane.
        expect(box.height).toBeLessThan(0.1);
        expect(box.base).toBeLessThanOrEqual(0);
    });
});

describe("buildTopologyBoxes", () => {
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

    test("emits one box per input/dropoff/charger cell, inbound item, and storage block", () => {
        const boxes = buildTopologyBoxes(topology);
        // 1 input + 2 dropoff + 1 charger + 2 inbound + 1 storage = 7.
        expect(boxes).toHaveLength(7);
    });

    test("floor markings are flat; the storage block is a raised solid cuboid", () => {
        const boxes = buildTopologyBoxes(topology);
        // the input slot's ground center matches its cell, drawn as a flat slab.
        expect(boxes[0]?.cx).toBeCloseTo(2);
        expect(boxes[0]?.cy).toBeCloseTo(0);
        expect(boxes[0]?.height).toBeLessThan(0.1);
        // the storage block sits at its cell but rises well above the floor.
        const storage = boxes.find((b) => b.cx === 3 && b.cy === 3);
        expect(storage).toBeDefined();
        expect(storage!.height).toBeGreaterThan(0.3);
        expect(storage!.hx).toBeLessThan(0.5);
    });

    test("input slot and dropoff use distinct colors", () => {
        const boxes = buildTopologyBoxes(topology);
        expect(boxes[0]?.color).not.toEqual(boxes[1]?.color);
    });

    test("draws each charger at its cell with its own color", () => {
        const boxes = buildTopologyBoxes(topology);
        const charger = boxes.find((b) => b.cx === 4 && b.cy === 6);
        expect(charger).toBeDefined();
        // distinct from the input-slot and dropoff floor colors.
        expect(charger?.color).not.toEqual(boxes[0]?.color);
        expect(charger?.color).not.toEqual(boxes[1]?.color);
    });

    test("stacks inbound items above the input slot, oldest lowest, tinted by color", () => {
        const boxes = buildTopologyBoxes(topology);
        // the two inbound markers sit over the input slot cell, above ground.
        const inbound = boxes.filter(
            (b) =>
                Math.abs(b.cx - 2) < 1e-6 &&
                Math.abs(b.cy - 0) < 1e-6 &&
                b.base > 0 &&
                b.hx < 0.5,
        );
        expect(inbound).toHaveLength(2);
        // the later item is stacked higher (larger base) than the first.
        expect(inbound[1]!.base).toBeGreaterThan(inbound[0]!.base);
        // first inbound item is red, tinted like the item palette.
        expect(inbound[0]?.color).toEqual(itemColorRgba("red"));
    });

    test("draws a stored-item marker on a stocked container, tinted by item color", () => {
        const stocked = {
            ...topology,
            storage: [{ x: 3, y: 3, items: ["green"] }],
        };
        const boxes = buildTopologyBoxes(stocked);
        // the marker sits on top of the container block (same cell, higher base).
        const marker = boxes.find(
            (b) =>
                b.cx === 3 && b.cy === 3 && b.color === itemColorRgba("green"),
        );
        expect(marker).toBeDefined();
        const block = boxes.find(
            (b) =>
                b.cx === 3 && b.cy === 3 && b.color !== itemColorRgba("green"),
        );
        expect(marker!.base).toBeGreaterThanOrEqual(block!.height);
    });
});

describe("buildOrderBoxes", () => {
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
        const boxes = buildOrderBoxes({
            ...base,
            dropoff: [],
            orders: [order("red", false)],
        });
        expect(boxes).toHaveLength(0);
    });

    test("emits nothing when there are no orders", () => {
        expect(buildOrderBoxes(base)).toHaveLength(0);
    });

    test("anchors the stack at the dropoff centroid", () => {
        const boxes = buildOrderBoxes({
            ...base,
            orders: [order("red", false)],
        });
        // centroid of (0,5) and (2,5) is (1,5).
        expect(boxes[0]?.cx).toBeCloseTo(1);
        expect(boxes[0]?.cy).toBeCloseTo(5);
        // markers rise above the ground plane.
        expect(boxes[0]!.base).toBeGreaterThan(0);
    });

    test("emits one item-colored cube per order, oldest lowest", () => {
        const boxes = buildOrderBoxes({
            ...base,
            orders: [order("red", false), order("blue", false)],
        });
        // one cube per order.
        expect(boxes).toHaveLength(2);
        expect(boxes[0]?.color).toEqual(itemColorRgba("red"));
        expect(boxes[1]?.color).toEqual(itemColorRgba("blue"));
        // both share the anchor footprint; the second stacks higher.
        expect(boxes[1]?.cx).toBeCloseTo(boxes[0]!.cx);
        expect(boxes[1]?.cy).toBeCloseTo(boxes[0]!.cy);
        expect(boxes[1]!.base).toBeGreaterThan(boxes[0]!.base);
    });

    test("a claimed order draws shorter than an unclaimed one", () => {
        const unclaimed = buildOrderBoxes({
            ...base,
            orders: [order("red", false)],
        });
        const claimed = buildOrderBoxes({
            ...base,
            orders: [order("red", true)],
        });
        expect(claimed[0]!.height).toBeLessThan(unclaimed[0]!.height);
    });

    test("caps at the oldest 8 and adds three overflow dots when more exist", () => {
        const orders = Array.from({ length: 11 }, (_, i) =>
            order(i % 2 === 0 ? "red" : "blue", false),
        );
        const boxes = buildOrderBoxes({ ...base, orders });
        // the three overflow dots share the neutral overflow color.
        const dots = boxes.filter(
            (b) => Math.abs(b.hx - b.hy) < 1e-9 && b.hx < 0.1,
        );
        expect(dots).toHaveLength(3);
        // 8 order cubes + 3 dots = 11 boxes total.
        expect(boxes).toHaveLength(8 + 3);
    });

    test("no overflow dots when orders exactly fill the cap", () => {
        const orders = Array.from({ length: 8 }, () => order("red", false));
        const boxes = buildOrderBoxes({ ...base, orders });
        // 8 order cubes, no dots.
        expect(boxes).toHaveLength(8);
    });
});

describe("buildPathableBoxes", () => {
    test("emits one box per grid cell when nothing is blocked", () => {
        const boxes = buildPathableBoxes({ width: 3, height: 2 }, []);
        expect(boxes).toHaveLength(6);
    });

    test("excludes cells occupied by storage containers", () => {
        const boxes = buildPathableBoxes({ width: 3, height: 2 }, [
            { x: 1, y: 0 },
            { x: 2, y: 1 },
        ]);
        // 6 cells minus 2 blocked = 4 pathable.
        expect(boxes).toHaveLength(4);
        // no pathable box sits at a blocked cell.
        const onBlocked = boxes.find((b) => b.cx === 1 && b.cy === 0);
        expect(onBlocked).toBeUndefined();
    });

    test("places each pathable slab at its cell, inset within it", () => {
        const boxes = buildPathableBoxes({ width: 2, height: 2 }, []);
        const origin = boxes.find((b) => b.cx === 0 && b.cy === 0);
        expect(origin).toBeDefined();
        // inset: narrower than a full cell (half-extent < 0.5) so the darker
        // footprint shows through as thin gaps between cells.
        expect(origin!.hx).toBeLessThan(0.5);
        expect(origin!.hx).toBeGreaterThan(0);
        // a thin floor slab, not a raised block.
        expect(origin!.height).toBeLessThan(0.1);
    });

    test("uses a single subtle color for every pathable cell", () => {
        const boxes = buildPathableBoxes({ width: 3, height: 3 }, []);
        const first = boxes[0]!.color;
        for (const b of boxes) {
            expect(b.color).toEqual(first);
        }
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

describe("buildRobotBoxes", () => {
    const view = (over: Partial<RobotView>): RobotView => ({
        id: 0,
        x: 1,
        y: 1,
        activity: "idle",
        battery: 100,
        ...over,
    });

    test("draws a body + battery track + battery fill for a healthy idle robot", () => {
        const boxes = buildRobotBoxes([view({})]);
        // body, track, fill = 3 (no carried marker when idle).
        expect(boxes).toHaveLength(3);
    });

    test("the body is a raised cuboid at the robot's cell", () => {
        const boxes = buildRobotBoxes([view({ x: 2, y: 3 })]);
        const body = boxes[0];
        expect(body?.cx).toBeCloseTo(2);
        expect(body?.cy).toBeCloseTo(3);
        expect(body!.height).toBeGreaterThan(0.1);
    });

    test("omits the battery fill when the robot is dead (battery 0)", () => {
        const boxes = buildRobotBoxes([view({ activity: "dead", battery: 0 })]);
        // body + empty track only (no fill).
        expect(boxes).toHaveLength(2);
    });

    test("tints a dead robot's body distinctly from a live robot's", () => {
        const live = buildRobotBoxes([view({ id: 0 })])[0];
        const dead = buildRobotBoxes([
            view({ id: 0, activity: "dead", battery: 0 }),
        ])[0];
        expect(dead?.color).not.toEqual(live?.color);
    });

    test("draws a carried-item marker for both toDropoff and toStore", () => {
        for (const activity of ["toDropoff", "toStore"]) {
            const boxes = buildRobotBoxes([
                view({ activity, carrying: "green" }),
            ]);
            // body + marker + track + fill = 4.
            expect(boxes).toHaveLength(4);
            const marker = boxes[1];
            expect(marker?.color).toEqual(itemColorRgba("green"));
            // the carried cube sits above the body.
            expect(marker!.base).toBeGreaterThanOrEqual(boxes[0]!.height);
        }
    });

    test("battery fill width is proportional to charge", () => {
        const full = buildRobotBoxes([view({ battery: 100 })]);
        const half = buildRobotBoxes([view({ battery: 50 })]);
        // the fill is the last box for a live robot.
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

describe("computeIsoCamera", () => {
    const grid = { width: 8, height: 6 };
    const width = 800;
    const height = 600;

    // apply the column-major viewProj to a world point, returning clip xyzw.
    const project = (
        m: readonly number[],
        wx: number,
        wy: number,
        wz: number,
    ): { x: number; y: number; z: number; w: number } => ({
        x: m[0]! * wx + m[4]! * wy + m[8]! * wz + m[12]!,
        y: m[1]! * wx + m[5]! * wy + m[9]! * wz + m[13]!,
        z: m[2]! * wx + m[6]! * wy + m[10]! * wz + m[14]!,
        w: m[3]! * wx + m[7]! * wy + m[11]! * wz + m[15]!,
    });

    test("emits a 16-float column-major matrix and a normalized light", () => {
        const cam = computeIsoCamera(grid, width, height);
        expect(cam.viewProj).toHaveLength(16);
        const [lx, ly, lz] = cam.light;
        expect(Math.hypot(lx, ly, lz)).toBeCloseTo(1);
    });

    test("centers the grid center at clip origin (orthographic, w=1)", () => {
        const cam = computeIsoCamera(grid, width, height);
        const c = project(cam.viewProj, grid.width / 2, grid.height / 2, 0);
        expect(c.w).toBeCloseTo(1);
        expect(c.x).toBeCloseTo(0);
        expect(c.y).toBeCloseTo(0);
    });

    test("+x goes down-right and +y goes down-left on screen (iso ground)", () => {
        const cam = computeIsoCamera(grid, width, height);
        const origin = project(cam.viewProj, 0, 0, 0);
        const px = project(cam.viewProj, 1, 0, 0);
        const py = project(cam.viewProj, 0, 1, 0);
        // clip +x is right, clip +y is up; a +x cell step moves right and down.
        expect(px.x).toBeGreaterThan(origin.x);
        expect(px.y).toBeLessThan(origin.y);
        // a +y cell step moves left and down.
        expect(py.x).toBeLessThan(origin.x);
        expect(py.y).toBeLessThan(origin.y);
    });

    test("height lifts a point up the screen (clip +y)", () => {
        const cam = computeIsoCamera(grid, width, height);
        const ground = project(cam.viewProj, 2, 2, 0);
        const raised = project(cam.viewProj, 2, 2, 1);
        expect(raised.y).toBeGreaterThan(ground.y);
    });

    test("front geometry gets a smaller depth so it wins depthCompare 'less'", () => {
        const cam = computeIsoCamera(grid, width, height);
        // a cell nearer the viewer (larger x+y) should have smaller clip z.
        const back = project(cam.viewProj, 0, 0, 0);
        const front = project(cam.viewProj, 7, 5, 0);
        expect(front.z).toBeLessThan(back.z);
        // a taller box at the same cell also comes forward (smaller z).
        const tall = project(cam.viewProj, 0, 0, 3);
        expect(tall.z).toBeLessThan(back.z);
    });

    test("clip depth stays within [0, 1] across the grid and stack heights", () => {
        const cam = computeIsoCamera(grid, width, height);
        for (const [x, y, z] of [
            [0, 0, 0],
            [grid.width, grid.height, 0],
            [grid.width, grid.height, 4],
            [0, 0, 4],
        ]) {
            const p = project(cam.viewProj, x!, y!, z!);
            expect(p.z).toBeGreaterThanOrEqual(0);
            expect(p.z).toBeLessThanOrEqual(1);
        }
    });

    test("the footprint's back corner stays strictly in front of the far plane", () => {
        // the footprint slab reaches (-1, -1) and dips below the ground; depth
        // 1 would fail depthCompare "less" against the cleared depth of 1.
        const cam = computeIsoCamera(grid, width, height);
        const footprint = buildFootprintBox(grid);
        const backCorner = project(
            cam.viewProj,
            footprint.cx - footprint.hx,
            footprint.cy - footprint.hy,
            footprint.base,
        );
        expect(backCorner.z).toBeGreaterThan(0);
        expect(backCorner.z).toBeLessThan(1);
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
