import { describe, test, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { App } from "../src/renderer/src/App";

// Monaco and its React wrapper pull in browser-only modules (workers, DOM
// measurement) that do not load under jsdom, so stub them for the shell test.
// We are asserting the shell composition and tab-switching, not Monaco itself.
vi.mock("monaco-editor", () => ({}));
vi.mock("@monaco-editor/react", () => ({
    default: () => <div data-testid="monaco-editor" />,
    loader: { config: () => undefined },
}));

// the harness client opens a real WebSocket; stub it so the shell test asserts
// composition without a live server. The client's own behavior is tested
// separately in the wpl-harness-client package.
vi.mock("wpl-harness-client", () => ({
    createHarnessClient: () => ({
        status: "connecting",
        startRun: () => Promise.resolve({ status: "running", tick: 0 }),
        stopRun: () => Promise.resolve({ status: "stopped", tick: 0 }),
        getState: () => Promise.resolve({ status: "idle", tick: 0 }),
        subscribe: () => () => undefined,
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

    test("switching to the editor tab shows the editor and hides the overlay", () => {
        render(<App />);
        fireEvent.click(screen.getByRole("tab", { name: "Policy Editor" }));
        expect(screen.getByTestId("editor-view")).toBeTruthy();
        expect(screen.getByTestId("monaco-editor")).toBeTruthy();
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
});
