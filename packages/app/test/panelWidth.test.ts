import { describe, expect, test } from "vitest";
import {
    clampLeftPanelWidth,
    DEFAULT_LEFT_PANEL_WIDTH,
    MAX_LEFT_PANEL_WIDTH,
    MIN_LEFT_PANEL_WIDTH,
} from "../src/renderer/src/shell/panelWidth";

describe("left-panel width clamping", () => {
    test("passes through a width inside the range", () => {
        expect(clampLeftPanelWidth(400)).toBe(400);
    });

    test("clamps below the minimum up to the minimum", () => {
        expect(clampLeftPanelWidth(MIN_LEFT_PANEL_WIDTH - 100)).toBe(
            MIN_LEFT_PANEL_WIDTH,
        );
    });

    test("clamps above the maximum down to the maximum", () => {
        expect(clampLeftPanelWidth(MAX_LEFT_PANEL_WIDTH + 100)).toBe(
            MAX_LEFT_PANEL_WIDTH,
        );
    });

    test("the default width is within the allowed range", () => {
        expect(DEFAULT_LEFT_PANEL_WIDTH).toBeGreaterThanOrEqual(
            MIN_LEFT_PANEL_WIDTH,
        );
        expect(DEFAULT_LEFT_PANEL_WIDTH).toBeLessThanOrEqual(
            MAX_LEFT_PANEL_WIDTH,
        );
    });
});
