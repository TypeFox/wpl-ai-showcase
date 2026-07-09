// the metrics + diagnostics overlay pinned to the top-right of the 3D view.
// There are four separate diagnostic groups by design — no single headline
// score (ADR-0010). This slice renders the group headings as placeholders; the
// live telemetry wiring lands with the sim.

const METRIC_GROUPS: readonly string[] = [
    "Orders / service",
    "Battery health",
    "Throughput / flow",
    "Motion / congestion",
];

/**
 * The metrics + diagnostics overlay for the simulation view. Renders the four
 * diagnostic group headings as placeholders until telemetry is wired in.
 */
export function MetricsOverlay(): React.JSX.Element {
    return (
        <div className="metrics-overlay" data-testid="metrics-overlay">
            {METRIC_GROUPS.map((group) => (
                <div key={group} className="metric-group">
                    <span className="metric-group-title">{group}</span>
                    <span className="metric-group-value">—</span>
                </div>
            ))}
        </div>
    );
}
