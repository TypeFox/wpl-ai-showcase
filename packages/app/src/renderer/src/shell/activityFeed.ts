import type { LogEvent, WireWorkflowResult } from "wpl-harness-server/protocol";

// pure derivation for the AI activity feed (ADR-0025 observability). Kept out of
// the .tsx component so the row shaping and time formatting stay unit-testable
// without a DOM.

/**
 * A finished improvement pass as held in the feed: the wire result plus the
 * client wall-clock time (epoch ms) at which the pass resolved.
 */
export interface FinishedWorkflowResult extends WireWorkflowResult {
    /** Epoch milliseconds when the pass finished, stamped on the client. */
    readonly finishedAt: number;
}

/** One entry in the activity feed: a pushed log line or a finished pass. */
export type FeedEntry = LogEvent | FinishedWorkflowResult;

/** One rendered feed row: a stable key, wall-clock time, level, and text. */
export interface FeedRow {
    /** Stable React key for the row. */
    readonly key: string;
    /** Kind of message, displayed to the user */
    readonly kind: string;
    /** Severity, mapped from the log level, for row styling. */
    readonly level: LogEvent["level"];
    /** The one-line message. */
    readonly message: string;
    /** Optional multi-line detail (diagnostics text, etc.). */
    readonly detail?: string;
    /** Local `HH:MM:SS` the pass finished; set only on result rows. */
    readonly finishedAt?: string;
}

/**
 * Format an epoch-millisecond timestamp as a zero-padded local HH:MM:SS. Pure so
 * the feed renders deterministically from the pushed `at` value.
 *
 * @param at epoch milliseconds (from the `log` event).
 * @returns the local time as `HH:MM:SS`.
 */
export function formatFeedTime(at: number): string {
    const d = new Date(at);
    const pad = (n: number): string => String(n).padStart(2, "0");
    return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

/**
 * Shape the pushed log events into renderable feed rows, oldest first. The key
 * combines the index with the timestamp so repeated identical lines stay stable.
 *
 * @param logs the log events collected for the current pass.
 * @returns the rows to render in the activity feed.
 */
export function feedRowsWithLogEvents(
    logs: readonly LogEvent[],
): readonly FeedRow[] {
    const rows: FeedRow[] = [];
    for (let i = 0; i < logs.length; i += 1) {
        const log = logs[i];
        rows.push({
            key: `${i}-${log.at}`,
            kind: log.kind,
            level: log.level,
            message: log.message,
            ...(log.detail ? { detail: log.detail } : {}),
        });
    }
    return rows;
}

function isLogEvent(obj: unknown): obj is LogEvent {
    return (
        obj instanceof Object &&
        (obj as { kind: string })["kind"] !== undefined &&
        (obj as { kind: string })["kind"] === "log"
    );
}

/**
 * Shape the pushed log events into renderable feed rows, oldest first. The key
 * combines the index with the timestamp so repeated identical lines stay stable.
 *
 * Result rows carry the formatted time the pass finished.
 *
 * @param logs the log events and finished passes, oldest first.
 * @returns the rows to render in the activity feed.
 */
export function feedHistoryWithLogEvents(
    logs: readonly FeedEntry[],
): readonly FeedRow[] {
    const rows: FeedRow[] = [];
    for (let i = 0; i < logs.length; i += 1) {
        const log = logs[i];
        if (isLogEvent(log)) {
            // log event
            rows.push({
                key: `${i}-${log.at}`,
                kind: log.level === "phase" ? "phase" : log.kind,
                level: log.level === "phase" ? "info" : log.level,
                message: log.message,
                ...(log.detail ? { detail: log.detail } : {}),
            });
        } else {
            // workflow result
            rows.push({
                key: `${i}`,
                kind: "result",
                level: "info",
                message: log.reportText,
                finishedAt: formatFeedTime(log.finishedAt),
            });
        }
    }
    return rows;
}
