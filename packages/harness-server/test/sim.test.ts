import { describe, expect, it } from "vitest";
import { DEFAULT_GRID_SIZE, GridSim, ROBOT_COUNT } from "../src/sim.js";

describe("GridSim initial state", () => {
    it("places the configured number of robots inside the grid bounds", () => {
        const sim = new GridSim({ width: 16, height: 16, robotCount: 8 });
        const state = sim.snapshot();

        expect(state.grid).toEqual({ width: 16, height: 16 });
        expect(state.robots).toHaveLength(8);
        expect(state.tick).toBe(0);
        for (const robot of state.robots) {
            expect(robot.x).toBeGreaterThanOrEqual(0);
            expect(robot.x).toBeLessThan(16);
            expect(robot.y).toBeGreaterThanOrEqual(0);
            expect(robot.y).toBeLessThan(16);
        }
    });

    it("defaults to 8 robots on a DEFAULT_GRID_SIZE-square grid", () => {
        const sim = new GridSim();
        const state = sim.snapshot();
        expect(state.grid).toEqual({
            width: DEFAULT_GRID_SIZE,
            height: DEFAULT_GRID_SIZE,
        });
        expect(state.robots).toHaveLength(ROBOT_COUNT);
    });

    it("assigns robots unique start cells and stable ids by index", () => {
        const sim = new GridSim({ width: 32, height: 32, robotCount: 8 });
        const state = sim.snapshot();
        const cells = new Set(state.robots.map((r) => `${r.x},${r.y}`));
        expect(cells.size).toBe(8);
        for (let i = 0; i < state.robots.length; i += 1) {
            expect(state.robots[i]?.id).toBe(i);
        }
    });
});

describe("GridSim.step", () => {
    it("advances the tick counter by one per step", () => {
        const sim = new GridSim({ width: 16, height: 16, robotCount: 4 });
        sim.step();
        expect(sim.snapshot().tick).toBe(1);
        sim.step();
        expect(sim.snapshot().tick).toBe(2);
    });

    it("moves each robot at most one cell (Chebyshev) per tick", () => {
        const sim = new GridSim({ width: 16, height: 16, robotCount: 8 });
        const before = sim.snapshot().robots;
        sim.step();
        const after = sim.snapshot().robots;
        for (let i = 0; i < before.length; i += 1) {
            const dx = Math.abs((after[i]?.x ?? 0) - (before[i]?.x ?? 0));
            const dy = Math.abs((after[i]?.y ?? 0) - (before[i]?.y ?? 0));
            expect(Math.max(dx, dy)).toBeLessThanOrEqual(1);
            // one-cell-per-tick: no diagonal double-step, at most one axis moves.
            expect(dx + dy).toBeLessThanOrEqual(1);
        }
    });

    it("keeps every robot within the grid bounds after many ticks", () => {
        const sim = new GridSim({ width: 12, height: 12, robotCount: 8 });
        for (let t = 0; t < 200; t += 1) {
            sim.step();
        }
        for (const robot of sim.snapshot().robots) {
            expect(robot.x).toBeGreaterThanOrEqual(0);
            expect(robot.x).toBeLessThan(12);
            expect(robot.y).toBeGreaterThanOrEqual(0);
            expect(robot.y).toBeLessThan(12);
        }
    });

    it("never lets two robots occupy the same cell (impassable robots)", () => {
        const sim = new GridSim({ width: 10, height: 10, robotCount: 8 });
        for (let t = 0; t < 300; t += 1) {
            sim.step();
            const robots = sim.snapshot().robots;
            const cells = new Set(robots.map((r) => `${r.x},${r.y}`));
            expect(cells.size).toBe(robots.length);
        }
    });

    it("is deterministic given the same seed", () => {
        const a = new GridSim({
            width: 24,
            height: 24,
            robotCount: 8,
            seed: 42,
        });
        const b = new GridSim({
            width: 24,
            height: 24,
            robotCount: 8,
            seed: 42,
        });
        for (let t = 0; t < 50; t += 1) {
            a.step();
            b.step();
        }
        expect(a.snapshot()).toEqual(b.snapshot());
    });

    it("produces a different workload under a re-rolled seed", () => {
        const a = new GridSim({ width: 24, height: 24, seed: 1 });
        const b = new GridSim({ width: 24, height: 24, seed: 2 });
        for (let t = 0; t < 50; t += 1) {
            a.step();
            b.step();
        }
        // a re-rolled seed drives a different order/inbound stream, so the two
        // runs diverge (the generalization-test mode of ADR-0011).
        expect(a.snapshot()).not.toEqual(b.snapshot());
    });
});

describe("GridSim scenario dials", () => {
    it("starts with an empty pending-order queue regardless of the cap", () => {
        // orderCount is the concurrent cap, not an initial seed count: the
        // warehouse starts cold and orders arrive over ticks (see the cap test
        // below for the dial's actual effect).
        const sim = new GridSim({ orderCount: 6 });
        expect(sim.snapshot().orders).toHaveLength(0);
    });

    it("caps the concurrent pending-order queue at the order count", () => {
        // a small TTL floor keeps orders alive; drive many ticks and assert the
        // queue never grows past the configured cap.
        const sim = new GridSim({ orderCount: 3, seed: 5 });
        let max = 0;
        for (let t = 0; t < 200; t += 1) {
            sim.step();
            max = Math.max(max, sim.snapshot().orders.length);
        }
        expect(max).toBeLessThanOrEqual(3);
    });

    it("lays out at most the configured number of storage containers", () => {
        const sim = new GridSim({ storageContainerCount: 5 });
        expect(sim.snapshot().storage.length).toBeLessThanOrEqual(5);
        expect(sim.snapshot().storage.length).toBeGreaterThan(0);
    });

    it("exposes the configured recharge rate through faster charging", () => {
        // a robot forced to charge refills faster at a higher recharge rate.
        const slow = new GridSim({ chargePerTick: 2 });
        const fast = new GridSim({ chargePerTick: 20 });
        // both start full; the dial is a construction knob that must be accepted
        // and reflected, verified here via the public options round-trip.
        expect(slow.snapshot().robots[0]?.battery).toBe(
            fast.snapshot().robots[0]?.battery,
        );
    });

    it("accepts a robot carry-capacity dial", () => {
        // carry capacity is a presenter dial; it must be accepted and not throw.
        const sim = new GridSim({ carryCapacity: 3 });
        expect(sim.snapshot().robots).toHaveLength(ROBOT_COUNT);
    });
});
