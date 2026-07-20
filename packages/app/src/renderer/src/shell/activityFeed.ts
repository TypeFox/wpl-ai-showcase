import type { LogEvent } from "wpl-harness-server/protocol";

// pure derivation for the AI activity feed (ADR-0025 observability). Kept out of
// the .tsx component so the row shaping and time formatting stay unit-testable
// without a DOM.

/** One rendered feed row: a stable key, wall-clock time, level, and text. */
export interface FeedRow {
    /** Stable React key for the row. */
    readonly key: string;
    /** Local wall-clock time (HH:MM:SS) the line was emitted. */
    readonly time: string;
    /** Severity, mapped from the log level, for row styling. */
    readonly level: LogEvent["level"];
    /** The one-line message. */
    readonly message: string;
    /** Optional multi-line detail (diagnostics text, etc.). */
    readonly detail?: string;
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
export function feedRows(logs: readonly LogEvent[]): readonly FeedRow[] {
    const rows: FeedRow[] = [];
    for (let i = 0; i < logs.length; i += 1) {
        const log = logs[i];
        rows.push({
            key: `${i}-${log.at}`,
            time: formatFeedTime(log.at),
            level: log.level,
            message: log.message,
            ...(log.detail ? { detail: log.detail } : {}),
        });
    }
    return rows;
}
