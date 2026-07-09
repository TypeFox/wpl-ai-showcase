import { describe, expect, it } from "vitest";
import {
    DEFAULT_HARNESS_URL,
    resolveHarnessUrl,
} from "../src/renderer/src/harness/resolveHarnessUrl";

describe("resolveHarnessUrl", () => {
    it("prefers the Electron preload port when present", () => {
        const url = resolveHarnessUrl(
            { api: { harnessPort: 51234 } },
            "ws://ignored",
        );
        expect(url).toBe("ws://localhost:51234");
    });

    it("falls back to the configured env url on the web", () => {
        const url = resolveHarnessUrl({}, "ws://example:9999");
        expect(url).toBe("ws://example:9999");
    });

    it("falls back to the default url when nothing is configured", () => {
        const url = resolveHarnessUrl({}, undefined);
        expect(url).toBe(DEFAULT_HARNESS_URL);
    });

    it("ignores an empty env url", () => {
        const url = resolveHarnessUrl({}, "");
        expect(url).toBe(DEFAULT_HARNESS_URL);
    });
});
