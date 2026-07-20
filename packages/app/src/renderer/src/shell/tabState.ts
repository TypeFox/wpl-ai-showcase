// pure state logic for the right-pane tabbed surface. Kept free of React so it
// can be unit-tested directly. The right pane shows the 3D sim XOR the Monaco
// policy editor, one at a time (see ADR-0016).

import type { WorkflowPhaseName } from "wpl-harness-server/protocol";

/** The two mutually-exclusive surfaces the right pane can display. */
export type RightTab = "sim" | "editor";

/** All right-pane tabs, in display order. */
export const RIGHT_TABS: readonly RightTab[] = ["sim", "editor"] as const;

/** The tab shown on startup — the sim, already running (see ADR-0016). */
export const DEFAULT_TAB: RightTab = "sim";

/**
 * Toggle between the two right-pane surfaces.
 *
 * @param current the currently active tab.
 * @returns the other tab.
 */
export function toggleTab(current: RightTab): RightTab {
    return current === "sim" ? "editor" : "sim";
}

/**
 * Human-readable label for a right-pane tab.
 *
 * @param tab the tab to label.
 * @returns the display label.
 */
export function tabLabel(tab: RightTab): string {
    switch (tab) {
        case "sim":
            return "Simulation";
        case "editor":
            return "Policy Editor";
    }
}

/**
 * The right-pane tab a workflow phase should drive the surface to, or `null`
 * when the phase implies no forced switch (ADR-0016: the pane follows AI
 * activity). The AI's edit steps surface the editor; its observe/run steps
 * surface the sim; the reasoning (`planning`) and terminal (`reported`) phases
 * leave whatever pane is active in place so the switch is never jarring.
 *
 * @param phase the pushed workflow phase (ADR-0025).
 * @returns the tab to switch to, or `null` to stay on the current tab.
 */
export function tabForPhase(phase: WorkflowPhaseName): RightTab | null {
    switch (phase) {
        case "editing":
        case "applying":
            return "editor";
        case "observing":
        case "running":
            return "sim";
        case "planning":
        case "reported":
            return null;
    }
}

/**
 * Whether the metrics + diagnostics overlay should be visible for a given tab.
 * The overlay is tied to the 3D view only; the editor stays clean (ADR-0016).
 *
 * @param tab the active tab.
 * @returns true when the overlay should render.
 */
export function isOverlayVisible(tab: RightTab): boolean {
    return tab === "sim";
}
