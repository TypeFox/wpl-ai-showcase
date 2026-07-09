import { describe, expect, it, vi } from "vitest";
import { HarnessSession } from "../src/session.js";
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
