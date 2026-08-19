import { describe, expect, it } from "vitest";
import { PolicyCompiler } from "../src/apply.js";
import {
    CHARGER_COUNT,
    DEFAULT_STORAGE_CAPACITY,
    GridSim,
} from "../src/sim.js";
import { makeDefaultSim } from "./helpers/default-sim.js";

/** Compile a WPL policy string to a strategy, throwing on any diagnostic. */
async function compileStrategy(src: string) {
    const result = await new PolicyCompiler().apply(src);
    if (!result.ok) {
        throw new Error("policy failed to compile");
    }
    return result.strategy;
}

// these tests cover the Sim 2b slice: the battery economy (drain per tick,
// scarce chargers, seek/charge/return, dead-as-obstacle) and the put-away flow
// (inbound items arrive at the top input slot, a robot retrieves and stores
// them in a finite-capacity container). Both flows contend for the same robots.
// See IMPL-PART-2-RESOLVED.md §2.

describe("GridSim battery economy", () => {
    it("exposes a battery level per robot that starts high", () => {
        const sim = new GridSim({ width: 24, height: 24, robotCount: 8 });
        for (const robot of sim.snapshot().robots) {
            expect(robot.battery).toBeGreaterThan(0);
            expect(robot.battery).toBeLessThanOrEqual(100);
        }
    });

    it("drains battery over time as robots operate", () => {
        const sim = new GridSim({ width: 24, height: 24, robotCount: 8 });
        const before = sim.snapshot().robots.map((r) => r.battery);
        for (let t = 0; t < 40; t += 1) {
            sim.step();
        }
        const after = sim.snapshot().robots.map((r) => r.battery);
        // at least one robot should have drained some battery.
        const drained = after.some((b, i) => b < (before[i] ?? 0));
        expect(drained).toBe(true);
    });

    it("provides fewer chargers than robots (real scarcity)", () => {
        const sim = new GridSim({ width: 24, height: 24, robotCount: 8 });
        const state = sim.snapshot();
        expect(state.chargers.length).toBe(CHARGER_COUNT);
        expect(state.chargers.length).toBeLessThan(state.robots.length);
    });

    it("recharges a low-battery robot back up once it reaches a charger", async () => {
        // a brisk drain forces robots to the chargers early; over a long run the
        // default policy must lift some robot's battery back up (charging).
        const sim = await makeDefaultSim({
            width: 24,
            height: 24,
            robotCount: 8,
            batteryDrainPerTick: 1,
        });
        // track, per robot, whether it charged and whether its battery rose
        // while charging (the recharge) within a single observation window.
        let sawCharging = false;
        let sawRecharge = false;
        const prevBattery = sim.snapshot().robots.map((r) => r.battery);
        for (let t = 0; t < 800 && !sawRecharge; t += 1) {
            sim.step();
            for (const robot of sim.snapshot().robots) {
                if (robot.activity === "charging") {
                    sawCharging = true;
                    if (robot.battery > (prevBattery[robot.id] ?? 0)) {
                        sawRecharge = true;
                    }
                }
                prevBattery[robot.id] = robot.battery;
            }
        }
        expect(sawCharging).toBe(true);
        expect(sawRecharge).toBe(true);
    });

    it("reports a reserved charger through hasChargerReserved() once reserveCharger() commits", async () => {
        // hasChargerReserved() must flip true the moment reserveCharger() claims a
        // charger and stay true across the whole approach — before the robot is
        // connected and refilling (which is what isCharging() reports). We prove
        // it end-to-end: a robot that has reserved a charger takes the "settled"
        // rule; only an unreserved low robot takes the "seeking" rule that
        // reserves. Seeing the settled rule own a tick means the builtin observed
        // the reservation the seeking rule established on a prior tick.
        const sim = new GridSim({
            width: 24,
            height: 24,
            robotCount: 8,
            batteryDrainPerTick: 1,
        });
        sim.setStrategy(
            await compileStrategy(`
                rule "settled on charger" when hasChargerReserved() {
                    charge()
                }
                rule "seeking charger" when currentCharge() < 0.3 {
                    if (reserveCharger()) { charge() } else { yield }
                }
                default { park() }
            `),
        );
        let sawSettled = false;
        for (let t = 0; t < 800 && !sawSettled; t += 1) {
            sim.step();
            sawSettled = sim
                .snapshot()
                .robots.some(
                    (r) => r.currentRule === 'rule "settled on charger"',
                );
        }
        expect(sawSettled).toBe(true);
    });

    it("reserveCharger() reserves once and charge() no-ops without a reservation", async () => {
        // charge() no longer bundles reservation: with a policy that only ever
        // calls charge() (never reserveCharger), no robot can connect, so no robot
        // ever enters the charging activity — proving the split.
        const noReserve = new GridSim({
            width: 24,
            height: 24,
            robotCount: 8,
            batteryDrainPerTick: 1,
        });
        noReserve.setStrategy(
            await compileStrategy(`
                rule "charge blindly" when currentCharge() < 0.9 { charge() }
                default { park() }
            `),
        );
        let sawCharging = false;
        for (let t = 0; t < 400 && !sawCharging; t += 1) {
            noReserve.step();
            sawCharging = noReserve
                .snapshot()
                .robots.some((r) => r.activity === "charging");
        }
        expect(sawCharging).toBe(false);

        // with reserveCharger() first, robots do connect and charge.
        const withReserve = new GridSim({
            width: 24,
            height: 24,
            robotCount: 8,
            batteryDrainPerTick: 1,
        });
        withReserve.setStrategy(
            await compileStrategy(`
                rule "charge" when currentCharge() < 0.9 {
                    if (reserveCharger()) { charge() } else { yield }
                }
                default { park() }
            `),
        );
        let sawChargingReserved = false;
        for (let t = 0; t < 400 && !sawChargingReserved; t += 1) {
            withReserve.step();
            sawChargingReserved = withReserve
                .snapshot()
                .robots.some((r) => r.activity === "charging");
        }
        expect(sawChargingReserved).toBe(true);
    });

    it("releaseCharger() frees the charger the tick after a robot connects", async () => {
        // with a rule that releases the instant isCharging() is true, a robot
        // connects on tick N (activity 'charging') and is flipped off on tick N+1.
        // So no robot is ever observed 'charging' on two consecutive ticks — the
        // release actually stops the charge cycle rather than the sim holding on.
        const sim = new GridSim({
            width: 24,
            height: 24,
            robotCount: 8,
            batteryDrainPerTick: 1,
        });
        sim.setStrategy(
            await compileStrategy(`
                rule "let go once charging" when isCharging() { releaseCharger() }
                rule "seek" when currentCharge() < 0.3 {
                    if (reserveCharger()) { charge() } else { yield }
                }
                default { park() }
            `),
        );
        const wasCharging = new Map<number, boolean>();
        let sawAnyCharge = false;
        for (let t = 0; t < 400; t += 1) {
            sim.step();
            for (const r of sim.snapshot().robots) {
                const charging = r.activity === "charging";
                if (charging) {
                    sawAnyCharge = true;
                    // must not have been charging on the immediately prior tick.
                    expect(wasCharging.get(r.id) ?? false).toBe(false);
                }
                wasCharging.set(r.id, charging);
            }
        }
        // sanity: the scenario actually exercised charging at all.
        expect(sawAnyCharge).toBe(true);
    });

    it("marks a robot dead when its battery is exhausted and it becomes an obstacle", () => {
        // no chargers at all -> robots cannot recharge and eventually die.
        const sim = new GridSim({
            width: 20,
            height: 20,
            robotCount: 4,
            batteryDrainPerTick: 3,
            chargerCount: 0,
        });
        let sawDead = false;
        for (let t = 0; t < 800 && !sawDead; t += 1) {
            sim.step();
            sawDead = sim.snapshot().robots.some((r) => r.activity === "dead");
        }
        expect(sawDead).toBe(true);

        // a dead robot never moves again (it is an obstacle) and its battery
        // stays at zero.
        const deadId = sim
            .snapshot()
            .robots.find((r) => r.activity === "dead")?.id;
        expect(deadId).toBeDefined();
        const posOf = (id: number) => {
            const r = sim.snapshot().robots.find((rr) => rr.id === id);
            return `${r?.x},${r?.y}`;
        };
        const start = posOf(deadId ?? -1);
        for (let t = 0; t < 100; t += 1) {
            sim.step();
        }
        expect(posOf(deadId ?? -1)).toBe(start);
        expect(
            sim.snapshot().robots.find((r) => r.id === deadId)?.battery,
        ).toBe(0);
    });
});

describe("GridSim put-away flow", () => {
    it("delivers inbound items to the input slot over time", () => {
        const sim = new GridSim({ width: 24, height: 24, robotCount: 8 });
        let sawInbound = false;
        for (let t = 0; t < 300 && !sawInbound; t += 1) {
            sim.step();
            sawInbound = sim.snapshot().inbound.length > 0;
        }
        expect(sawInbound).toBe(true);
    });

    it("stores inbound items into containers (put-away increases stored stock)", async () => {
        const sim = await makeDefaultSim({
            width: 24,
            height: 24,
            robotCount: 8,
            seed: 3,
        });
        for (let t = 0; t < 1500; t += 1) {
            sim.step();
        }
        // the default put-away flow should have stored at least one item.
        expect(sim.snapshot().putAway).toBeGreaterThan(0);
    });

    it("keeps making progress over a long run (no leaked-claim stall)", async () => {
        // regression: a robot that claimed an inbound item then abandoned it
        // (diverting to charge, parking, or going idle after another job) used to
        // leak the claim — the record-side `claimedBy` stayed set forever. Those
        // stale claims pinned the inbound queue at its cap, so `maybeSpawnInbound`
        // stopped topping it up, the put-away flow starved, stock dried out, and
        // the whole fleet eventually parked with throughput frozen. Assert the
        // fleet is still delivering AND putting away in the SECOND half of a long
        // run, not just early on.
        const sim = await makeDefaultSim({ robotCount: 8, seed: 1 });
        for (let t = 0; t < 600; t += 1) {
            sim.step();
        }
        const mid = sim.snapshot();
        for (let t = 0; t < 600; t += 1) {
            sim.step();
        }
        const end = sim.snapshot();
        // both flows advanced in the back half — the fleet did not stall out.
        expect(end.delivered).toBeGreaterThan(mid.delivered);
        expect(end.putAway).toBeGreaterThan(mid.putAway);
        // and the inbound queue is not pegged full with nothing claimable, which
        // is the fingerprint of the leak (claimed but never worked).
        const unclaimed = end.inbound.filter((i) => !i.claimed).length;
        expect(unclaimed).toBeGreaterThan(0);
    });

    it("never pins more inbound claims than robots can hold", async () => {
        // a robot holds at most one inbound claim at a time, so the number of
        // claimed inbound items can never exceed the robot count. Before the fix,
        // stale claims accumulated well past that ceiling.
        const sim = await makeDefaultSim({ robotCount: 8, seed: 1 });
        for (let t = 0; t < 1200; t += 1) {
            sim.step();
            const claimed = sim
                .snapshot()
                .inbound.filter((i) => i.claimed).length;
            expect(claimed).toBeLessThanOrEqual(8);
        }
    });

    it("enforces finite storage capacity (no container overflows)", () => {
        const sim = new GridSim({
            width: 24,
            height: 24,
            robotCount: 8,
            storageCapacity: 3,
        });
        for (let t = 0; t < 1500; t += 1) {
            sim.step();
            for (const container of sim.snapshot().storage) {
                expect(container.items.length).toBeLessThanOrEqual(3);
            }
        }
    });

    it("reports a finite default storage capacity on each container", () => {
        const sim = new GridSim({ width: 24, height: 24, robotCount: 4 });
        for (const container of sim.snapshot().storage) {
            expect(container.capacity).toBe(DEFAULT_STORAGE_CAPACITY);
            expect(container.items.length).toBeLessThanOrEqual(
                container.capacity,
            );
        }
    });
});

describe("GridSim contention (both flows on the same robots)", () => {
    it("runs both fulfillment and put-away without breaking the sim invariants", async () => {
        const sim = await makeDefaultSim({
            width: 24,
            height: 24,
            robotCount: 8,
        });
        for (let t = 0; t < 1200; t += 1) {
            sim.step();
            const robots = sim.snapshot().robots;
            // impassable robots: no two live robots share a cell.
            const cells = new Set(robots.map((r) => `${r.x},${r.y}`));
            expect(cells.size).toBe(robots.length);
        }
        const final = sim.snapshot();
        // both flows made progress on the same pool of robots.
        expect(final.delivered).toBeGreaterThan(0);
        expect(final.putAway).toBeGreaterThan(0);
    });

    it("stays deterministic with the battery + put-away flows active", () => {
        const a = new GridSim({
            width: 22,
            height: 22,
            robotCount: 8,
            seed: 9,
        });
        const b = new GridSim({
            width: 22,
            height: 22,
            robotCount: 8,
            seed: 9,
        });
        for (let t = 0; t < 500; t += 1) {
            a.step();
            b.step();
        }
        expect(a.snapshot()).toEqual(b.snapshot());
    });
});
