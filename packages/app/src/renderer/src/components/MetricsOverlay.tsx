// the metrics + diagnostics overlay, stacked under the run controls at the
// top-left of the 3D view. There are four separate diagnostic groups by design
// — no single headline score (ADR-0010). The Sim 2b signals the renderer
// already receives (battery health, put-away/inbound counts, order backlog) are
// surfaced live here; the full per-tick telemetry store and the remaining group
// values land with the telemetry slice (warehouse-robotics-sim-4yx).

import { useState } from "react";
import type { HarnessState } from "wpl-harness-server/protocol";
import { summarizeMetrics } from "../sim/metricsSummary";

/**
 * The metrics + diagnostics overlay for the simulation view. Renders the four
 * diagnostic groups, populated from the latest harness snapshot, under a
 * header that collapses the groups to free the sim view behind them.
 *
 * @param state the latest harness snapshot, or undefined before the first tick
 */
export function MetricsOverlay({
    state,
}: {
    state: HarnessState | undefined;
}): React.JSX.Element {
    const [collapsed, setCollapsed] = useState(false);
    const groups = summarizeMetrics(state);
    return (
        <div
            className="metrics-overlay"
            data-testid="metrics-overlay"
            data-collapsed={collapsed ? "" : undefined}
        >
            <div className="metrics-header">
                <button
                    type="button"
                    className="presenter-collapse-button"
                    data-testid="metrics-collapse-button"
                    aria-expanded={!collapsed}
                    aria-label={
                        collapsed ? "Expand metrics" : "Collapse metrics"
                    }
                    title={collapsed ? "Expand metrics" : "Collapse metrics"}
                    onClick={() => setCollapsed((prev) => !prev)}
                >
                    {collapsed ? "▸" : "▾"}
                </button>
                <span className="metrics-header-label">Metrics</span>
            </div>
            {!collapsed &&
                groups.map((group) => (
                    <div key={group.title} className="metric-group">
                        <span className="metric-group-title">
                            {group.title}
                        </span>
                        <span className="metric-group-value">
                            {group.value}
                        </span>
                    </div>
                ))}
        </div>
    );
}
