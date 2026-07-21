// the left pane: the AI workflow + control surface. This is where the user
// asks the agent for changes and watches the scripted workflow run. It shows
// the live connection, the current workflow phase, and the before/after
// findings report from the most recent improvement pass (ADR-0025).
import { useState } from "react";
import { useHarness } from "../harness/HarnessProvider";
import { usePolicySource } from "../shell/policySource";
import { ConnectionStatus } from "./ConnectionStatus";
import { WorkflowLog } from "./WorkflowLog";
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
export function LeftPanel({
    style,
}: {
    style?: React.CSSProperties;
}): React.JSX.Element {
    const { phase, logs, lastResult, requestImprovement } = useHarness();
    const { policySource, setPolicySource } = usePolicySource();
    const [request, setRequest] = useState("");
    const [submitting, setSubmitting] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const trimmed = request.trim();
    const canSubmit = trimmed.length > 0 && !submitting;

    // fire one scripted six-step pass against the live editor draft (48a.4).
    // one pass at a time: the input is locked while a pass runs, and the
    // request is cleared only on success so a failed pass can be retried.
    const submit = async (): Promise<void> => {
        if (!canSubmit) {
            return;
        }
        setSubmitting(true);
        setError(null);
        try {
            const result = await requestImprovement({
                request: trimmed,
                policySource,
            });
            // adopt the AI's edited policy into the shared draft on a successful
            // apply — the editor view watches the draft and writes it into the
            // live Monaco model. A blocked apply carries no editedSource and
            // leaves the editor as-is (ADR-0015).
            if (result.applied && result.editedSource !== undefined) {
                setPolicySource(result.editedSource);
            }
            setRequest("");
        } catch (cause) {
            setError(cause instanceof Error ? cause.message : String(cause));
        } finally {
            setSubmitting(false);
        }
    };

    // Cmd/Ctrl+Enter submits; plain Enter inserts a newline (multi-line input).
    const onKeyDown = (event: React.KeyboardEvent): void => {
        if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
            event.preventDefault();
            void submit();
        }
    };

    return (
        <aside className="left-panel" data-testid="left-panel" style={style}>
            <h1 className="left-panel-title">Warehouse Robotics Sim</h1>
            <section className="left-panel-section">
                <h2>Harness</h2>
                <ConnectionStatus />
            </section>
            <section className="left-panel-section">
                <h2>AI Workflow</h2>
                <form
                    className="ask-agent"
                    data-testid="ask-agent"
                    onSubmit={(event) => {
                        event.preventDefault();
                        void submit();
                    }}
                >
                    <textarea
                        className="ask-agent-input"
                        data-testid="ask-agent-input"
                        placeholder="Ask the agent to improve the policy — e.g. “improve delivery”"
                        rows={3}
                        value={request}
                        disabled={submitting}
                        onChange={(event) => setRequest(event.target.value)}
                        onKeyDown={onKeyDown}
                    />
                    <button
                        type="submit"
                        className="ask-agent-submit"
                        data-testid="ask-agent-submit"
                        disabled={!canSubmit}
                    >
                        {submitting ? "Running…" : "Ask the agent"}
                    </button>
                    {error !== null ? (
                        <p className="ask-agent-error" role="alert">
                            {error}
                        </p>
                    ) : null}
                </form>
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
                <WorkflowLog logs={logs} />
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
