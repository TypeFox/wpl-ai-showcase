import { describe, test, expect, vi } from "vitest";
import { render, screen, fireEvent, act } from "@testing-library/react";
import type { HarnessEvent } from "wpl-harness-server/protocol";
import { App } from "../src/renderer/src/App";

// captured subscribe callback so a test can push workflow phase events and
// assert the two-pane auto-switch (ADR-0016, ADR-0025).
let capturedOnEvent: ((event: HarnessEvent) => void) | undefined;

// the WPL editor stack (monaco-languageclient extended mode + the LS web-worker)
// pulls in browser-only modules that do not load under jsdom, so stub the boot
// function. EditorView itself stays real — it still renders the editor-view
// container — and we assert shell composition + tab-switching, not Monaco.
vi.mock("../src/renderer/src/editor/wplEditor", () => ({
    startWplEditor: () =>
        Promise.resolve({
            getText: () => "",
            setText: () => {},
            setReadOnly: () => {},
            dispose: () => Promise.resolve(),
        }),
}));

// the harness client opens a real WebSocket; stub it so the shell test asserts
// composition without a live server. The client's own behavior is tested
// separately in the wpl-harness-client package.
vi.mock("wpl-harness-client", () => ({
    createHarnessClient: () => ({
        status: "connecting",
        startRun: () => Promise.resolve({ status: "running", tick: 0 }),
        stopRun: () => Promise.resolve({ status: "stopped", tick: 0 }),
        restartRun: () => Promise.resolve({ status: "running", tick: 0 }),
        resetRun: () => Promise.resolve({ status: "running", tick: 0 }),
        getState: () => Promise.resolve({ status: "idle", tick: 0 }),
        setScenario: () => Promise.resolve({ status: "idle", tick: 0 }),
        setSpeed: () => Promise.resolve({ status: "idle", tick: 0 }),
        reseed: () => Promise.resolve({ status: "idle", tick: 0 }),
        requestImprovement: () => Promise.resolve({ reportText: "" }),
        subscribe: (onEvent: (event: HarnessEvent) => void) => {
            capturedOnEvent = onEvent;
            return () => {
                capturedOnEvent = undefined;
            };
        },
        close: () => undefined,
    }),
}));

describe("two-pane application shell", () => {
    test("renders the left AI/control panel and the right tabbed surface", () => {
        render(<App />);
        expect(screen.getByTestId("left-panel")).toBeTruthy();
        expect(screen.getByTestId("tabbed-surface")).toBeTruthy();
    });

    test("starts on the sim tab with the metrics overlay and WebGPU canvas", () => {
        render(<App />);
        expect(screen.getByTestId("sim-view")).toBeTruthy();
        expect(screen.getByTestId("sim-canvas")).toBeTruthy();
        expect(screen.getByTestId("metrics-overlay")).toBeTruthy();
        expect(screen.queryByTestId("editor-view")).toBeNull();
    });

    test("the metrics overlay collapses to its header and expands again", () => {
        render(<App />);
        const toggle = screen.getByTestId("metrics-collapse-button");
        expect(screen.getByText("Orders / service")).toBeTruthy();
        fireEvent.click(toggle);
        expect(toggle.getAttribute("aria-expanded")).toBe("false");
        expect(screen.queryByText("Orders / service")).toBeNull();
        fireEvent.click(toggle);
        expect(screen.getByText("Orders / service")).toBeTruthy();
    });

    test("switching to the editor tab shows the editor and hides the overlay", () => {
        render(<App />);
        fireEvent.click(screen.getByRole("tab", { name: "Policy Editor" }));
        expect(screen.getByTestId("editor-view")).toBeTruthy();
        expect(screen.queryByTestId("sim-view")).toBeNull();
        expect(screen.queryByTestId("metrics-overlay")).toBeNull();
    });

    test("switching back to the sim tab restores the sim view", () => {
        render(<App />);
        fireEvent.click(screen.getByRole("tab", { name: "Policy Editor" }));
        fireEvent.click(screen.getByRole("tab", { name: "Simulation" }));
        expect(screen.getByTestId("sim-view")).toBeTruthy();
        expect(screen.queryByTestId("editor-view")).toBeNull();
    });

    test("a workflow phase event auto-switches the right pane (ADR-0025)", () => {
        render(<App />);
        // starts on the sim.
        expect(screen.getByTestId("sim-view")).toBeTruthy();

        // the AI enters the editing phase → the editor surfaces.
        act(() => {
            capturedOnEvent?.({ kind: "workflow", phase: "editing" });
        });
        expect(screen.getByTestId("editor-view")).toBeTruthy();
        expect(screen.queryByTestId("sim-view")).toBeNull();

        // it restarts the sim → the pane flips back.
        act(() => {
            capturedOnEvent?.({ kind: "workflow", phase: "running" });
        });
        expect(screen.getByTestId("sim-view")).toBeTruthy();
        expect(screen.queryByTestId("editor-view")).toBeNull();
    });
});
