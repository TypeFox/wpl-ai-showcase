// pure state logic for the resizable left control panel. Kept free of React so
// it can be unit-tested directly. The left panel has a user-draggable width;
// the right pane flexes to fill whatever remains (see ADR-0016).

/** Smallest the left panel may be dragged, in pixels. */
export const MIN_LEFT_PANEL_WIDTH = 240;

/** Largest the left panel may be dragged, in pixels. */
export const MAX_LEFT_PANEL_WIDTH = 720;

/** The left panel's width on first load, in pixels. */
export const DEFAULT_LEFT_PANEL_WIDTH = 320;

/**
 * Clamp a proposed left-panel width to the allowed range.
 *
 * @param width the proposed width in pixels.
 * @returns the width clamped to `[MIN_LEFT_PANEL_WIDTH, MAX_LEFT_PANEL_WIDTH]`.
 */
export function clampLeftPanelWidth(width: number): number {
    if (width < MIN_LEFT_PANEL_WIDTH) {
        return MIN_LEFT_PANEL_WIDTH;
    }
    if (width > MAX_LEFT_PANEL_WIDTH) {
        return MAX_LEFT_PANEL_WIDTH;
    }
    return width;
}
