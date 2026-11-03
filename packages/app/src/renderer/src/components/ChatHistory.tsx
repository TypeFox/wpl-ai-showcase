import { useEffect, useRef } from "react";
import {
    type FeedEntry,
    feedHistoryWithLogEvents,
} from "../shell/activityFeed";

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
 * @param entries the log events and finished passes, oldest first; finished
 *   passes end with the time they completed.
 * @param busy whether a pass is still in flight; renders a transient spinner
 *   row at the tail that is removed once the pass completes (never persisted in
 *   the feed history).
 * @param busyMessage the label shown next to the transient spinner row.
 * @param streamingText the plan-step model's live assistant text for the
 *   in-flight pass; rendered as a transient row above the spinner so the
 *   reasoning is visible token-by-token. Empty when nothing is streaming.
 */
export function ChatHistory({
    entries,
    busy = false,
    busyMessage = "Working...",
    streamingText = "",
}: {
    readonly entries: readonly FeedEntry[];
    readonly busy?: boolean;
    readonly busyMessage?: string;
    readonly streamingText?: string;
}): React.JSX.Element | null {
    const endRef = useRef<HTMLDivElement | null>(null);
    // keep the newest line in view as the pass streams in — including the
    // transient busy row and the live streamed text, so the tail stays visible.
    useEffect(() => {
        endRef.current?.scrollIntoView({ block: "end" });
    }, [entries.length, busy, streamingText]);

    if (entries.length === 0 && !busy && streamingText.length === 0) {
        return null;
    }

    const rows = feedHistoryWithLogEvents(entries);
    return (
        <div className="workflow-log" data-testid="workflow-log">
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
                        {row.finishedAt !== undefined ? (
                            <span
                                className="workflow-log-finished"
                                data-testid="workflow-log-finished"
                            >
                                finished at {row.finishedAt}
                            </span>
                        ) : null}
                    </li>
                ))}
                {streamingText.length > 0 ? (
                    <li
                        className="workflow-log-row workflow-log-stream"
                        data-testid="workflow-log-stream"
                        data-level="info"
                        aria-live="polite"
                    >
                        <span className="workflow-log-time">[ ai ]</span>
                        <span className="workflow-log-message">
                            {streamingText}
                        </span>
                    </li>
                ) : null}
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
