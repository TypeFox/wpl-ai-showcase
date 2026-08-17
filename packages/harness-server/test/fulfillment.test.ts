import { describe, expect, it } from "vitest";
import { PolicyCompiler } from "../src/apply.js";
import { GridSim } from "../src/sim.js";
import { makeDefaultSim } from "./helpers/default-sim.js";

/** Compile a WPL policy string to a strategy, throwing on any diagnostic. */
async function compileStrategy(src: string) {
    const result = await new PolicyCompiler().apply(src);
    if (!result.ok) {
        const detail = result.diagnostics
            .map((d) => `${d.line}:${d.character} ${d.message}`)
            .join("; ");
        throw new Error(`policy failed to compile: ${detail}`);
    }
    return result.strategy;
}

// these tests cover the Sim 2a slice: fixed I/O topology, storage containers,
// snapshot A* pathing, impassable robots, and the built-in fulfillment flow
// (locate -> pickup -> travel to dropoff -> deliver). See ADR-0009 and
// IMPL-PART-2-RESOLVED.md §2.

describe("GridSim topology", () => {
    it("places a fixed input slot at the top and a dropoff zone at the bottom", () => {
        const sim = new GridSim({ width: 24, height: 24, robotCount: 4 });
        const state = sim.snapshot();

        // input slot sits in the top row band; dropoff zone in the bottom band.
        expect(state.inputSlot.y).toBeLessThan(state.grid.height / 2);
        expect(state.dropoff.length).toBeGreaterThan(0);
        for (const cell of state.dropoff) {
            expect(cell.y).toBeGreaterThan(state.grid.height / 2);
        }
    });

    it("places storage containers between the input slot and the dropoff zone", () => {
        const sim = new GridSim({ width: 24, height: 24, robotCount: 4 });
        const state = sim.snapshot();

        expect(state.storage.length).toBeGreaterThan(0);
        for (const container of state.storage) {
            expect(container.y).toBeGreaterThan(state.inputSlot.y);
            const belowAnyDropoff = state.dropoff.some(
                (d) => container.y < d.y,
            );
            expect(belowAnyDropoff).toBe(true);
        }
    });

    it("starts with empty storage containers (stock accrues via put-away)", () => {
        const sim = new GridSim({ width: 24, height: 24, robotCount: 4 });
        const state = sim.snapshot();
        const totalItems = state.storage.reduce(
            (sum, c) => sum + c.items.length,
            0,
        );
        // the warehouse starts cold: no seeded stock.
        expect(totalItems).toBe(0);
    });

    it("starts with an empty order queue (orders arrive over ticks)", () => {
        const sim = new GridSim({ width: 24, height: 24, robotCount: 4 });
        const state = sim.snapshot();
        // no orders at start; maybeSpawnOrders fills the queue over ticks.
        expect(state.orders.length).toBe(0);
    });
});

describe("GridSim fulfillment flow", () => {
    it("never lets two robots occupy the same cell (impassable robots)", () => {
        const sim = new GridSim({ width: 24, height: 24, robotCount: 8 });
        for (let t = 0; t < 400; t += 1) {
            sim.step();
            const robots = sim.snapshot().robots;
            const cells = new Set(robots.map((r) => `${r.x},${r.y}`));
            expect(cells.size).toBe(robots.length);
        }
    });

    it("moves each robot at most one cell per tick", () => {
        const sim = new GridSim({ width: 24, height: 24, robotCount: 8 });
        let before = sim.snapshot().robots;
        for (let t = 0; t < 200; t += 1) {
            sim.step();
            const after = sim.snapshot().robots;
            for (let i = 0; i < before.length; i += 1) {
                const dx = Math.abs((after[i]?.x ?? 0) - (before[i]?.x ?? 0));
                const dy = Math.abs((after[i]?.y ?? 0) - (before[i]?.y ?? 0));
                expect(dx + dy).toBeLessThanOrEqual(1);
            }
            before = after;
        }
    });

    it("delivers orders end-to-end under the default policy", async () => {
        const sim = await makeDefaultSim({
            width: 24,
            height: 24,
            robotCount: 8,
        });
        for (let t = 0; t < 1500; t += 1) {
            sim.step();
        }
        // the compiled default policy should have completed some deliveries.
        expect(sim.snapshot().delivered).toBeGreaterThan(0);
    });

    it("robots carry an item between pickup and delivery", async () => {
        const sim = await makeDefaultSim({
            width: 24,
            height: 24,
            robotCount: 8,
        });
        let sawCarrying = false;
        for (let t = 0; t < 1500 && !sawCarrying; t += 1) {
            sim.step();
            sawCarrying = sim
                .snapshot()
                .robots.some((r) => r.carrying !== undefined);
        }
        expect(sawCarrying).toBe(true);
    });

    it("is deterministic given the same seed", () => {
        const a = new GridSim({
            width: 20,
            height: 20,
            robotCount: 8,
            seed: 7,
        });
        const b = new GridSim({
            width: 20,
            height: 20,
            robotCount: 8,
            seed: 7,
        });
        for (let t = 0; t < 300; t += 1) {
            a.step();
            b.step();
        }
        expect(a.snapshot()).toEqual(b.snapshot());
    });

    it("keeps every robot within the grid bounds", () => {
        const sim = new GridSim({ width: 20, height: 20, robotCount: 8 });
        for (let t = 0; t < 500; t += 1) {
            sim.step();
            for (const robot of sim.snapshot().robots) {
                expect(robot.x).toBeGreaterThanOrEqual(0);
                expect(robot.x).toBeLessThan(20);
                expect(robot.y).toBeGreaterThanOrEqual(0);
                expect(robot.y).toBeLessThan(20);
            }
        }
    });
});

describe("GridSim park() floor", () => {
    it("returns displaced robots to their own start cells", async () => {
        // a robot's home is the distinct cell it began the run at, so the
        // tick-0 snapshot records every home before anything moves.
        const sim = await makeDefaultSim({
            width: 20,
            height: 20,
            robotCount: 6,
        });
        const homes = new Map(
            sim.snapshot().robots.map((r) => [r.id, { x: r.x, y: r.y }]),
        );

        // run the full default work ladder so the robots scatter off home.
        for (let t = 0; t < 80; t += 1) {
            sim.step();
        }
        const displaced = sim.snapshot().robots.some((r) => {
            const home = homes.get(r.id);
            return home !== undefined && (r.x !== home.x || r.y !== home.y);
        });
        expect(displaced).toBe(true);

        // now swap to a park-only floor and let them all head home.
        sim.setStrategy(await compileStrategy("default { park() }"));
        for (let t = 0; t < 120; t += 1) {
            sim.step();
        }

        // every robot has parked exactly on its own home cell and gone idle.
        for (const robot of sim.snapshot().robots) {
            const home = homes.get(robot.id);
            expect({ x: robot.x, y: robot.y }).toEqual(home);
            expect(robot.activity).toBe("idle");
        }
    });

    it("a park-only policy never moves an already-home robot", async () => {
        const sim = new GridSim({ width: 16, height: 16, robotCount: 4 });
        const before = sim.snapshot().robots.map((r) => ({ x: r.x, y: r.y }));
        sim.setStrategy(await compileStrategy("default { park() }"));
        for (let t = 0; t < 20; t += 1) {
            sim.step();
        }
        const after = sim.snapshot().robots.map((r) => ({ x: r.x, y: r.y }));
        expect(after).toEqual(before);
    });
});
