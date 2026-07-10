// the left pane: the AI workflow + control surface. This is where the user
// asks the agent for changes and watches the scripted workflow run. The agent
// loop, telemetry summary, and controls land in later slices; this slice is a
// labelled placeholder so the two-pane shell is complete through every layer.
import { ConnectionStatus } from "./ConnectionStatus";

/**
 * The left AI workflow + control panel. Placeholder content for the scaffold,
 * plus the live harness connection status (ADR-0017 seam).
 */
export function LeftPanel(): React.JSX.Element {
    return (
        <aside className="left-panel" data-testid="left-panel">
            <h1 className="left-panel-title">Warehouse Robotics Sim</h1>
            <section className="left-panel-section">
                <h2>Harness</h2>
                <ConnectionStatus />
            </section>
            <section className="left-panel-section">
                <h2>AI Workflow</h2>
                <p className="placeholder">
                    Ask the agent to improve the policy — the scripted workflow
                    lands in a later slice.
                </p>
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
