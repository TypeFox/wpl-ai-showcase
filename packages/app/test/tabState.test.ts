import { describe, test, expect } from "vitest";
import {
    DEFAULT_TAB,
    RIGHT_TABS,
    isOverlayVisible,
    tabForPhase,
    tabLabel,
    toggleTab,
} from "../src/renderer/src/shell/tabState";

describe("right-pane tab state", () => {
    test("toggleTab switches sim to editor", () => {
        expect(toggleTab("sim")).toBe("editor");
    });

    test("toggleTab switches editor back to sim", () => {
        expect(toggleTab("editor")).toBe("sim");
    });

    test("toggleTab is its own inverse", () => {
        expect(toggleTab(toggleTab("sim"))).toBe("sim");
    });

    test("the default startup tab is the simulation", () => {
        expect(DEFAULT_TAB).toBe("sim");
    });

    test("there are exactly two tabs, sim and editor", () => {
        expect(RIGHT_TABS).toEqual(["sim", "editor"]);
    });

    test("tabLabel gives human-readable labels", () => {
        expect(tabLabel("sim")).toBe("Simulation");
        expect(tabLabel("editor")).toBe("Policy Editor");
    });

    test("the metrics overlay shows on the sim view only", () => {
        expect(isOverlayVisible("sim")).toBe(true);
        expect(isOverlayVisible("editor")).toBe(false);
    });
});

describe("workflow phase → right-pane tab (ADR-0016 auto-switch)", () => {
    test("editing and applying surface the editor", () => {
        expect(tabForPhase("editing")).toBe("editor");
        expect(tabForPhase("applying")).toBe("editor");
    });

    test("observing and running surface the sim", () => {
        expect(tabForPhase("observing")).toBe("sim");
        expect(tabForPhase("running")).toBe("sim");
    });

    test("planning and reported force no switch (stay on current tab)", () => {
        expect(tabForPhase("planning")).toBeNull();
        expect(tabForPhase("reported")).toBeNull();
    });
});
