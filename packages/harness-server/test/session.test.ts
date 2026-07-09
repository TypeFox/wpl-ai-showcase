import { describe, expect, it, vi } from "vitest";
import { HarnessSession } from "../src/session.js";
import { RPC_METHOD_NOT_FOUND, type RpcRequest } from "../src/protocol.js";

describe("HarnessSession.dispatch", () => {
    it("returns idle state for getState before any run", () => {
        const session = new HarnessSession();
        const response = session.dispatch({ id: "1", method: "getState" });
        expect(response.error).toBeUndefined();
        expect(response.result).toEqual({ status: "idle", tick: 0 });
    });

    it("transitions idle -> running on startRun with a run id", () => {
        const session = new HarnessSession();
        const response = session.dispatch({ id: "1", method: "startRun" });
        expect(response.result).toEqual({
            status: "running",
            tick: 0,
            runId: "run-1",
        });
    });

    it("transitions running -> stopped on stopRun", () => {
        const session = new HarnessSession();
        session.dispatch({ id: "1", method: "startRun" });
        const response = session.dispatch({ id: "2", method: "stopRun" });
        expect(response.result).toEqual({
            status: "stopped",
            tick: 0,
            runId: "run-1",
        });
    });

    it("acknowledges subscribe with the current state", () => {
        const session = new HarnessSession();
        const response = session.dispatch({ id: "1", method: "subscribe" });
        expect(response.result).toEqual({
            subscribed: true,
            state: { status: "idle", tick: 0 },
        });
    });

    it("returns method-not-found for an unknown method", () => {
        const session = new HarnessSession();
        const request = { id: "1", method: "explode" } as unknown as RpcRequest;
        const response = session.dispatch(request);
        expect(response.error?.code).toBe(RPC_METHOD_NOT_FOUND);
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
