import { useEffect, useRef } from "react";
import type { LogEvent, WireWorkflowResult } from "wpl-harness-server/protocol";
import { feedHistoryWithLogEvents } from "../shell/activityFeed";

// the scrolling AI-activity feed for one improvement pass (ADR-0025
// observability). Thin by design: the row shaping + time formatting is the pure
// `feedRows` helper so it stays unit-testable; this component only renders and
// keeps the view pinned to the newest line. Purely informational — it does not
// drive the auto-switch (that follows the phase, ADR-0025).

/**
 * Renders the timestamped activity feed: one line per pushed observability
 * event (phase transitions, LLM request/response timing, tool calls,
 * diagnostics, apply outcome), auto-scrolled to the latest line so a stalling
 * pass is visible at a glance.
 *
 * @param logs the log events collected for the current pass, oldest first.
 * @param busy whether a pass is still in flight; renders a transient spinner
 *   row at the tail that is removed once the pass completes (never persisted in
 *   the feed history).
 * @param busyMessage the label shown next to the transient spinner row.
 */
export function ChatHistory({
    entries,
    busy = false,
    busyMessage = "Working...",
}: {
    readonly entries: readonly (LogEvent | WireWorkflowResult)[];
    readonly busy?: boolean;
    readonly busyMessage?: string;
}): React.JSX.Element | null {
    const endRef = useRef<HTMLDivElement | null>(null);
    // keep the newest line in view as the pass streams in — including the
    // transient busy row, so the spinner stays visible while work runs.
    useEffect(() => {
        endRef.current?.scrollIntoView({ block: "end" });
    }, [entries.length, busy]);

    if (entries.length === 0 && !busy) {
        return null;
    }

    const rows = feedHistoryWithLogEvents(entries);
    return (
        <div className="workflow-log" data-testid="workflow-log">
            <h3 className="workflow-log-title">AI Activity</h3>
            <ol className="workflow-log-feed">
                {rows.map((row) => (
                    <li
                        key={row.key}
                        className="workflow-log-row"
                        data-level={row.level}
                    >
                        <span className="workflow-log-time">
                            [ {row.kind} ]
                        </span>
                        <span className="workflow-log-message">
                            {row.message}
                        </span>
                        {row.detail !== undefined ? (
                            <pre className="workflow-log-detail">
                                {row.detail}
                            </pre>
                        ) : null}
                    </li>
                ))}
                {busy ? (
                    <li
                        className="workflow-log-row workflow-log-busy"
                        data-testid="workflow-log-busy"
                        aria-live="polite"
                    >
                        <span className="spinner" aria-hidden="true" />
                        <span className="workflow-log-message">
                            {busyMessage}
                        </span>
                    </li>
                ) : null}
                <div ref={endRef} />
            </ol>
        </div>
    );
}
