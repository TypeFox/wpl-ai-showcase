// pure derivation for the before/after findings report shown in the left panel
// (ADR-0025). Kept free of React so it is unit-testable without a DOM. The
// numbers are symptoms, never a diagnosis (ADR-0014) — we only surface the
// headline order-service metrics side by side; the narrative lives in
// `reportText`.

import type { WireWorkflowResult } from "wpl-harness-server/protocol";

/** A single before→after metric row for display. */
export interface ReportRow {
    /** The metric label. */
    readonly label: string;
    /** The "before" value, formatted, or "—" when there was no before observation. */
    readonly before: string;
    /** The "after" value, formatted, or "—" when the pass did not restart. */
    readonly after: string;
}

/** Format a rate/count to one decimal place; whole numbers stay whole. */
function fmt(value: number): string {
    return Number.isInteger(value) ? String(value) : value.toFixed(1);
}

/**
 * Derive the headline before→after rows from a completed improvement pass. Uses
 * the order-service group (the metrics the canonical "improve delivery" walk-
 * through moves). A missing before/after observation renders as an em dash.
 *
 * @param result the completed improvement pass.
 * @returns the rows to render, in display order.
 */
export function reportRows(result: WireWorkflowResult): readonly ReportRow[] {
    const before = result.before?.ordersService ?? null;
    const after = result.after?.ordersService ?? null;
    const row = (
        label: string,
        pick: (g: NonNullable<typeof before>) => number,
    ): ReportRow => ({
        label,
        before: before === null ? "—" : fmt(pick(before)),
        after: after === null ? "—" : fmt(pick(after)),
    });
    return [
        row("Fulfilled / min", (g) => g.fulfilledPerMin),
        row("Expired / min", (g) => g.expiredPerMin),
        row("Fulfillment rate %", (g) => g.fulfillmentRatePct),
        row("Avg latency (ticks)", (g) => g.avgLatencyTicks),
    ];
}
