import type { WireWorkflowResult } from "wpl-harness-server/protocol";
import { reportRows } from "../shell/workflowReport";

// the before/after findings report for one improvement pass (ADR-0025). Thin by
// design: the before→after row derivation is the pure `reportRows` helper so it
// stays unit-testable; this component only renders. Strictly factual, never a
// diagnosis (ADR-0014).

/**
 * Renders the before/after findings from the most recent improvement pass: the
 * headline order-service metrics side by side plus the factual narrative.
 *
 * @param result the completed improvement pass.
 */
export function WorkflowReport({
    result,
}: {
    readonly result: WireWorkflowResult;
}): React.JSX.Element {
    const rows = reportRows(result);
    return (
        <div className="workflow-report" data-testid="workflow-report">
            <table className="report-table">
                <thead>
                    <tr>
                        <th>Metric</th>
                        <th>Before</th>
                        <th>After</th>
                    </tr>
                </thead>
                <tbody>
                    {rows.map((row) => (
                        <tr key={row.label}>
                            <td>{row.label}</td>
                            <td>{row.before}</td>
                            <td>{row.after}</td>
                        </tr>
                    ))}
                </tbody>
            </table>
            <p className="report-text" data-testid="report-text">
                {result.reportText}
            </p>
        </div>
    );
}
