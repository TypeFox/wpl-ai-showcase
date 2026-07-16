import { describe, expect, it, vi } from "vitest";
import {
    DEFAULT_TICK_INTERVAL_MS,
    HarnessSession,
    MIN_TICK_INTERVAL_MS,
} from "../src/session.js";
import { DEFAULT_GRID_SIZE } from "../src/sim.js";
import {
    RPC_METHOD_NOT_FOUND,
    type HarnessState,
    type RpcRequest,
} from "../src/protocol.js";

describe("HarnessSession.dispatch", () => {
    it("returns idle state with a populated grid/robots for getState", () => {
        const session = new HarnessSession();
        const response = session.dispatch({ id: "1", method: "getState" });
        expect(response.error).toBeUndefined();
        const state = response.result as HarnessState;
        expect(state.status).toBe("idle");
        expect(state.tick).toBe(0);
        expect(state.grid).toEqual({
            width: DEFAULT_GRID_SIZE,
            height: DEFAULT_GRID_SIZE,
        });
        expect(state.robots).toHaveLength(8);
    });

    it("transitions idle -> running on startRun with a run id", () => {
        const session = new HarnessSession();
        const response = session.dispatch({ id: "1", method: "startRun" });
        const state = response.result as HarnessState;
        expect(state.status).toBe("running");
        expect(state.runId).toBe("run-1");
        expect(state.tick).toBe(0);
    });

    it("transitions running -> stopped on stopRun", () => {
        const session = new HarnessSession();
        session.dispatch({ id: "1", method: "startRun" });
        const response = session.dispatch({ id: "2", method: "stopRun" });
        const state = response.result as HarnessState;
        expect(state.status).toBe("stopped");
        expect(state.runId).toBe("run-1");
    });

    it("resumes a paused run without resetting the sim or run id", () => {
        const session = new HarnessSession();
        session.startRun();
        session.tickOnce();
        session.tickOnce();
        session.stopRun();

        const response = session.dispatch({ id: "1", method: "startRun" });
        const state = response.result as HarnessState;
        // same run, and the tick count is preserved rather than reset to 0.
        expect(state.status).toBe("running");
        expect(state.runId).toBe("run-1");
        expect(state.tick).toBe(2);
    });

    it("restarts a paused run on a fresh run id from the pinned seed", () => {
        const session = new HarnessSession();
        session.startRun();
        session.tickOnce();
        session.tickOnce();
        session.stopRun();

        const response = session.dispatch({ id: "1", method: "restartRun" });
        const state = response.result as HarnessState;
        // running again, fresh run id, and the sim is rebuilt (tick reset to 0).
        expect(state.status).toBe("running");
        expect(state.runId).toBe("run-2");
        expect(state.tick).toBe(0);
    });

    it("restart retains presenter scenario dials rather than resetting them", () => {
        const session = new HarnessSession();
        session.setScenario({ robotCount: 4, orderCount: 5 });
        session.startRun();
        session.tickOnce();

        const state = session.restartRun();
        // dials the presenter set stay in effect across the restart.
        expect(state.robots).toHaveLength(4);
        expect(state.orders).toHaveLength(5);
        expect(state.scenario.robotCount).toBe(4);
    });

    it("acknowledges subscribe with the current state", () => {
        const session = new HarnessSession();
        const response = session.dispatch({ id: "1", method: "subscribe" });
        const result = response.result as {
            subscribed: boolean;
            state: HarnessState;
        };
        expect(result.subscribed).toBe(true);
        expect(result.state.status).toBe("idle");
    });

    it("returns method-not-found for an unknown method", () => {
        const session = new HarnessSession();
        const request = { id: "1", method: "explode" } as unknown as RpcRequest;
        const response = session.dispatch(request);
        expect(response.error?.code).toBe(RPC_METHOD_NOT_FOUND);
    });
});

describe("HarnessSession seeding (ADR-0011)", () => {
    it("pins the seed so restarting reproduces the identical workload", () => {
        const session = new HarnessSession();
        session.startRun();
        for (let t = 0; t < 40; t += 1) {
            session.tickOnce();
        }
        const first = session.getState();

        // stop, then start again from idle-equivalent: reset to idle first.
        session.stopRun();
        // a fresh start on the SAME pinned seed must replay the same workload.
        session.resetToIdle();
        session.startRun();
        for (let t = 0; t < 40; t += 1) {
            session.tickOnce();
        }
        const second = session.getState();

        expect(second.orders).toEqual(first.orders);
        expect(second.delivered).toBe(first.delivered);
        expect(second.robots).toEqual(first.robots);
    });

    it("reseed re-rolls the pinned seed, changing the workload on restart", () => {
        const session = new HarnessSession();
        session.startRun();
        for (let t = 0; t < 40; t += 1) {
            session.tickOnce();
        }
        const before = session.getState();

        session.stopRun();
        session.resetToIdle();
        // user-only reseed: fresh conditions on demand.
        const reseeded = session.reseed();
        expect(reseeded.seed).not.toBe(before.seed);

        session.startRun();
        for (let t = 0; t < 40; t += 1) {
            session.tickOnce();
        }
        const after = session.getState();
        expect(after.orders).not.toEqual(before.orders);
    });

    it("carries the pinned seed and effective scenario on state", () => {
        const session = new HarnessSession();
        const state = session.getState();
        expect(typeof state.seed).toBe("number");
        expect(state.scenario.robotCount).toBe(8);
        expect(state.scenario.chargePerTick).toBeGreaterThan(0);
    });
});

describe("HarnessSession scenario dials", () => {
    it("applies scenario dials on the next start from idle", () => {
        const session = new HarnessSession();
        session.setScenario({ robotCount: 4, orderCount: 5, chargerCount: 2 });
        const state = session.startRun();
        expect(state.robots).toHaveLength(4);
        expect(state.orders).toHaveLength(5);
        expect(state.chargers).toHaveLength(2);
        expect(state.scenario.robotCount).toBe(4);
    });

    it("dispatches setScenario and reseed as coarse verbs", () => {
        const session = new HarnessSession();
        const set = session.dispatch({
            id: "1",
            method: "setScenario",
            params: { orderTtlTicks: 50 },
        });
        expect(set.error).toBeUndefined();
        const reseed = session.dispatch({ id: "2", method: "reseed" });
        expect(reseed.error).toBeUndefined();
        const state = reseed.result as HarnessState;
        expect(typeof state.seed).toBe("number");
    });

    it("does not reseed as a side effect of startRun (ADR-0011)", () => {
        const session = new HarnessSession();
        const seed = session.getState().seed;
        session.startRun();
        session.stopRun();
        session.resetToIdle();
        session.startRun();
        // starting a run never changes the workload; only reseed does.
        expect(session.getState().seed).toBe(seed);
    });
});

describe("HarnessSession speed control", () => {
    it("carries the default tick interval on state", () => {
        const session = new HarnessSession();
        const state = session.getState();
        expect(state.tickIntervalMs).toBe(DEFAULT_TICK_INTERVAL_MS);
        expect(session.getTickIntervalMs()).toBe(DEFAULT_TICK_INTERVAL_MS);
    });

    it("applies a speed change live, mid-run, without a restart", () => {
        const session = new HarnessSession();
        session.startRun();
        // a mid-run speed change takes effect immediately.
        const changed = session.setSpeed({ tickIntervalMs: 100 });
        expect(changed.status).toBe("running");
        expect(changed.tickIntervalMs).toBe(100);
        expect(session.getTickIntervalMs()).toBe(100);
    });

    it("retains the live speed across a restart", () => {
        const session = new HarnessSession();
        session.startRun();
        session.setSpeed({ tickIntervalMs: 100 });
        const restarted = session.restartRun();
        expect(restarted.tickIntervalMs).toBe(100);
    });

    it("reflects a speed change immediately while idle", () => {
        const session = new HarnessSession();
        const state = session.setSpeed({ tickIntervalMs: 500 });
        expect(state.status).toBe("idle");
        expect(state.tickIntervalMs).toBe(500);
    });

    it("floors the tick interval to the minimum", () => {
        const session = new HarnessSession();
        const state = session.setSpeed({ tickIntervalMs: 1 });
        expect(state.tickIntervalMs).toBe(MIN_TICK_INTERVAL_MS);
    });

    it("dispatches setSpeed as a coarse verb", () => {
        const session = new HarnessSession();
        const response = session.dispatch({
            id: "1",
            method: "setSpeed",
            params: { tickIntervalMs: 125 },
        });
        expect(response.error).toBeUndefined();
        const state = response.result as HarnessState;
        expect(state.tickIntervalMs).toBe(125);
    });
});

describe("HarnessSession.tickOnce", () => {
    it("advances the tick and emits a tick event while running", () => {
        const session = new HarnessSession();
        const listener = vi.fn();
        session.addEventListener(listener);
        session.startRun();

        const state = session.tickOnce();
        expect(state?.tick).toBe(1);
        expect(state?.status).toBe("running");
        expect(listener).toHaveBeenCalledTimes(1);
        const event = listener.mock.calls[0]?.[0];
        expect(event.kind).toBe("tick");
        expect(event.state.tick).toBe(1);
    });

    it("is a no-op when not running", () => {
        const session = new HarnessSession();
        const listener = vi.fn();
        session.addEventListener(listener);

        expect(session.tickOnce()).toBeUndefined();
        expect(listener).not.toHaveBeenCalled();
        expect(session.getState().tick).toBe(0);
    });

    it("stops advancing after stopRun", () => {
        const session = new HarnessSession();
        session.startRun();
        session.tickOnce();
        session.stopRun();
        expect(session.tickOnce()).toBeUndefined();
        expect(session.getState().tick).toBe(1);
    });
});

describe("HarnessSession events", () => {
    it("delivers emitted events to listeners until unsubscribed", () => {
        const session = new HarnessSession();
        const listener = vi.fn();
        const unsubscribe = session.addEventListener(listener);

        session.emit({ kind: "tick", state: session.getState() });
        expect(listener).toHaveBeenCalledTimes(1);

        unsubscribe();
        session.emit({ kind: "tick", state: session.getState() });
        expect(listener).toHaveBeenCalledTimes(1);
    });
});
