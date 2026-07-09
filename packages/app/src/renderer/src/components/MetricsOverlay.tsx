// the metrics + diagnostics overlay pinned to the top-right of the 3D view.
// There are four separate diagnostic groups by design — no single headline
// score (ADR-0010). The Sim 2b signals the renderer already receives (battery
// health, put-away/inbound counts, order backlog) are surfaced live here; the
// full per-tick telemetry store and the remaining group values land with the
// telemetry slice (warehouse-robotics-sim-4yx).

import type { HarnessState } from "wpl-harness-server/protocol";
import { summarizeMetrics } from "../sim/metricsSummary";

/**
 * The metrics + diagnostics overlay for the simulation view. Renders the four
 * diagnostic groups, populated from the latest harness snapshot.
 *
 * @param state the latest harness snapshot, or undefined before the first tick
 */
export function MetricsOverlay({
    state,
}: {
    state: HarnessState | undefined;
}): React.JSX.Element {
    const groups = summarizeMetrics(state);
    return (
        <div className="metrics-overlay" data-testid="metrics-overlay">
            {groups.map((group) => (
                <div key={group.title} className="metric-group">
                    <span className="metric-group-title">{group.title}</span>
                    <span className="metric-group-value">{group.value}</span>
                </div>
            ))}
        </div>
    );
}
