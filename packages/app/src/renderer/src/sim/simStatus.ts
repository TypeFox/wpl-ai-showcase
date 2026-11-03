import type { ConnectionStatus } from "wpl-harness-client";
import type { HarnessState } from "wpl-harness-server/protocol";

/** The lifecycle of the WebGPU renderer backing the sim canvas. */
export type GpuStatus = "initializing" | "ready" | "unavailable" | "error";

/** The sim status line: its text and whether it reports a problem. */
export interface SimStatusLine {
    readonly label: string;
    readonly tone: "info" | "error";
    /** when set, the label trails animated dots to signal ongoing activity. */
    readonly animated?: boolean;
}

/**
 * Derive the sim view's status line. Problems that block the sim (no WebGPU,
 * no harness connection) take precedence; otherwise it reports where the run
 * stands, so the presenter can tell an untouched initial state from a pause.
 *
 * @param gpu the WebGPU renderer status
 * @param connection the harness connection status
 * @param state the latest harness snapshot, if one has arrived
 * @returns the status line to display
 */
export function simStatusLine(
    gpu: GpuStatus,
    connection: ConnectionStatus,
    state: HarnessState | undefined,
): SimStatusLine {
    if (gpu === "unavailable") {
        return {
            label: "WebGPU unavailable in this environment",
            tone: "error",
        };
    }
    if (gpu === "error") {
        return { label: "WebGPU initialization failed", tone: "error" };
    }
    if (connection === "disconnected") {
        return {
            label: "Simulation unreachable: harness server is not connected",
            tone: "error",
        };
    }
    if (connection === "connecting") {
        return { label: "Connecting to simulation…", tone: "info" };
    }
    if (gpu === "initializing") {
        return { label: "Initializing WebGPU…", tone: "info" };
    }
    if (state === undefined) {
        return { label: "Loading simulation…", tone: "info" };
    }
    if (state.status === "running") {
        return { label: "Running", tone: "info", animated: true };
    }
    if (state.status === "stopped") {
        return { label: `Paused at tick ${state.tick}`, tone: "info" };
    }
    return { label: "Initial state: press Run to start", tone: "info" };
}
