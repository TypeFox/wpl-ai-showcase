import { describe, expect, it } from "vitest";
import type { HarnessState } from "wpl-harness-server/protocol";
import { simStatusLine } from "../src/renderer/src/sim/simStatus";

// the sim status line reports blocking problems first (WebGPU, then the harness
// connection), otherwise where the run stands: initial state, running, paused.
function stateWith(status: HarnessState["status"], tick = 0): HarnessState {
    return { status, tick } as HarnessState;
}

describe("simStatusLine", () => {
    it("shows the initial state when connected and idle", () => {
        expect(simStatusLine("ready", "connected", stateWith("idle"))).toEqual({
            label: "Initial state: press Run to start",
            tone: "info",
        });
    });

    it("distinguishes running from paused", () => {
        expect(
            simStatusLine("ready", "connected", stateWith("running")),
        ).toEqual({ label: "Running", tone: "info", animated: true });
        expect(
            simStatusLine("ready", "connected", stateWith("stopped", 42)).label,
        ).toBe("Paused at tick 42");
    });

    it("waits for the first snapshot after connecting", () => {
        expect(simStatusLine("ready", "connected", undefined).label).toBe(
            "Loading simulation…",
        );
    });

    it("flags a lost harness connection as an error, even with a stale frame", () => {
        expect(
            simStatusLine("ready", "disconnected", stateWith("running")),
        ).toEqual({
            label: "Simulation unreachable: harness server is not connected",
            tone: "error",
        });
    });

    it("reports connecting before the harness is reached", () => {
        expect(simStatusLine("ready", "connecting", undefined).label).toBe(
            "Connecting to simulation…",
        );
    });

    it("puts a WebGPU failure ahead of the connection status", () => {
        expect(simStatusLine("unavailable", "disconnected", undefined)).toEqual(
            {
                label: "WebGPU unavailable in this environment",
                tone: "error",
            },
        );
        expect(simStatusLine("error", "connected", undefined).tone).toBe(
            "error",
        );
    });
});
