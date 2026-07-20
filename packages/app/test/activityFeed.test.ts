import { describe, expect, test } from "vitest";
import type { LogEvent } from "wpl-harness-server/protocol";
import {
    feedRows,
    formatFeedTime,
} from "../src/renderer/src/shell/activityFeed";

// a log event at the given epoch-ms `at`, with sensible defaults.
function log(over: Partial<LogEvent> & { at: number }): LogEvent {
    return {
        kind: "log",
        level: "info",
        message: "phase → planning",
        ...over,
    };
}

describe("formatFeedTime", () => {
    test("formats epoch-ms as zero-padded local HH:MM:SS", () => {
        // build the expected string from the same local clock so the test is
        // timezone-independent.
        const at = new Date(2026, 6, 20, 9, 4, 1).getTime();
        expect(formatFeedTime(at)).toBe("09:04:01");
    });
});

describe("feedRows", () => {
    test("shapes events oldest-first with stable keys and formatted times", () => {
        const t0 = new Date(2026, 6, 20, 12, 0, 0).getTime();
        const rows = feedRows([
            log({ at: t0, message: "requestImprovement" }),
            log({ at: t0 + 1000, level: "warn", message: "1 diagnostic" }),
        ]);
        expect(rows).toEqual([
            {
                key: `0-${t0}`,
                time: "12:00:00",
                level: "info",
                message: "requestImprovement",
            },
            {
                key: `1-${t0 + 1000}`,
                time: "12:00:01",
                level: "warn",
                message: "1 diagnostic",
            },
        ]);
    });

    test("carries the optional detail block through", () => {
        const at = new Date(2026, 6, 20, 12, 0, 0).getTime();
        const rows = feedRows([
            log({
                at,
                level: "error",
                message: "apply BLOCKED",
                detail: "bad guard",
            }),
        ]);
        expect(rows[0].detail).toBe("bad guard");
    });

    test("omits detail when absent", () => {
        const at = new Date(2026, 6, 20, 12, 0, 0).getTime();
        const rows = feedRows([log({ at })]);
        expect("detail" in rows[0]).toBe(false);
    });

    test("returns an empty list for no events", () => {
        expect(feedRows([])).toEqual([]);
    });
});
