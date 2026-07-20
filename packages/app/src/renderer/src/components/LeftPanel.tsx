// the left pane: the AI workflow + control surface. This is where the user
// asks the agent for changes and watches the scripted workflow run. It shows
// the live connection, the current workflow phase, and the before/after
// findings report from the most recent improvement pass (ADR-0025).
import { useHarness } from "../harness/HarnessProvider";
import { ConnectionStatus } from "./ConnectionStatus";
import { WorkflowReport } from "./WorkflowReport";

/** Human-readable label per workflow phase (matches the six-step workflow). */
const PHASE_LABEL: Record<string, string> = {
    observing: "Observing current metrics…",
    planning: "Planning an improvement…",
    editing: "Editing the policy…",
    applying: "Applying the change…",
    running: "Restarting the sim…",
    reported: "Reported.",
};

/**
 * The left AI workflow + control panel: the live harness connection status, the
 * current workflow phase, and the before/after findings report (ADR-0025).
 */
export function LeftPanel(): React.JSX.Element {
    const { phase, lastResult } = useHarness();
    return (
        <aside className="left-panel" data-testid="left-panel">
            <h1 className="left-panel-title">Warehouse Robotics Sim</h1>
            <section className="left-panel-section">
                <h2>Harness</h2>
                <ConnectionStatus />
            </section>
            <section className="left-panel-section">
                <h2>AI Workflow</h2>
                {phase === null ? (
                    <p className="placeholder">
                        Ask the agent to improve the policy — the scripted
                        six-step workflow runs one pass and reports back.
                    </p>
                ) : (
                    <p
                        className="workflow-phase"
                        data-testid="workflow-phase"
                        data-phase={phase}
                    >
                        {PHASE_LABEL[phase] ?? phase}
                    </p>
                )}
                {lastResult !== null ? (
                    <WorkflowReport result={lastResult} />
                ) : null}
            </section>
            <section className="left-panel-section">
                <h2>Controls</h2>
                <p className="placeholder">
                    Presenter scenario dials and the user-only reseed control
                    live with the sim view (right pane). They are deliberately
                    not part of the AI tool surface (ADR-0011).
                </p>
            </section>
        </aside>
    );
}
