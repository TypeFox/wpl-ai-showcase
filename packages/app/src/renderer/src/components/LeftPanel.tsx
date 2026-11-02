// the left pane: the AI workflow + control surface. This is where the user
// asks the agent for changes and watches the scripted workflow run. It shows
// the live connection, the current workflow phase, and the before/after
// findings report from the most recent improvement pass (ADR-0025).
import { useState } from "react";
import { useHarness } from "../harness/HarnessProvider";
import { usePolicySource } from "../shell/policySource";
import { ConnectionStatus } from "./ConnectionStatus";
import { ChatHistory } from "./ChatHistory";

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
    const {
        phase,
        busy: harnessBusy,
        logs,
        streamingText,
        requestImprovement,
        cancelImprovement,
    } = useHarness();
    const { policySource, setPolicySource } = usePolicySource();
    const [request, setRequest] = useState("");
    const [submitting, setSubmitting] = useState(false);
    const [error, setError] = useState<string | null>(null);

    // a pass is "in flight" while the local request is running (covers the gap
    // before the first phase event arrives) OR the harness reports a non-terminal
    // phase. Drives the transient spinner + the UI lock; state-driven so it
    // clears the moment the pass completes (never persisted in the feed).
    const busy = (submitting && phase !== "reported") || harnessBusy;

    const trimmed = request.trim();
    const canSubmit = trimmed.length > 0 && !busy;
    const busyMessage =
        phase !== null ? (PHASE_LABEL[phase] ?? phase) : "Working…";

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

    // Enter submits; Shift+Enter inserts a newline. IME composition is left
    // alone so confirming a candidate never fires a pass.
    const onKeyDown = (event: React.KeyboardEvent): void => {
        if (
            event.key === "Enter" &&
            !event.shiftKey &&
            !event.nativeEvent.isComposing
        ) {
            event.preventDefault();
            void submit();
        }
    };

    return (
        <aside className="left-panel" data-testid="left-panel" style={style}>
            <h1 className="left-panel-title">Warehouse Robotics Sim</h1>
            <section className="left-panel-section">
                <h2>Harness</h2> <ConnectionStatus />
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
                        {busy ? (
                            <span className="spinner" aria-hidden="true" />
                        ) : null}
                        {PHASE_LABEL[phase] ?? phase}
                    </p>
                )}
                <ChatHistory
                    entries={logs}
                    busy={busy}
                    busyMessage={busyMessage}
                    streamingText={streamingText}
                />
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
                        disabled={busy}
                        onChange={(event) => setRequest(event.target.value)}
                        onKeyDown={onKeyDown}
                    />
                    <div className="ask-agent-footer">
                        <span
                            className="ask-agent-hint"
                            data-testid="ask-agent-hint"
                        >
                            <kbd>Enter</kbd> to send, <kbd>Shift</kbd> +{" "}
                            <kbd>Enter</kbd> for a new line
                        </span>
                        {busy ? (
                            // while a pass is in flight this cancels it; a plain
                            // button (not submit) so it never re-fires a pass.
                            <button
                                type="button"
                                className="ask-agent-cancel"
                                data-testid="ask-agent-cancel"
                                onClick={() => cancelImprovement()}
                            >
                                Cancel
                            </button>
                        ) : null}
                    </div>
                    {error !== null ? (
                        <p className="ask-agent-error" role="alert">
                            {error}
                        </p>
                    ) : null}
                </form>
            </section>
        </aside>
    );
}
