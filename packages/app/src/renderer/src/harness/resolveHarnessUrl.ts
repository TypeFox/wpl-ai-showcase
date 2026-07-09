// resolves the harness WebSocket URL for whichever thin client is running
// (ADR-0017). In Electron the main process forks the harness sidecar and hands
// the port to the renderer via the preload `window.api.harnessPort`; on the web
// the page connects to a configured default. This is the only per-target
// difference — the client module itself is identical.

/** The default harness URL used by the standalone web target. */
export const DEFAULT_HARNESS_URL = "ws://localhost:8787";

/** Shape of the (optional) preload-exposed API this resolver reads. */
interface HarnessWindowApi {
    readonly harnessPort?: number;
}

/**
 * Resolve the harness WebSocket URL for the current environment.
 *
 * Precedence: the Electron preload port (if present) wins; otherwise a
 * Vite-injected `VITE_HARNESS_URL`; otherwise the web default.
 *
 * @param win the window object to read the preload API from (injectable for tests)
 * @param envUrl an optional configured URL (e.g. `import.meta.env.VITE_HARNESS_URL`)
 * @returns the resolved `ws://` URL
 */
export function resolveHarnessUrl(
    win: { api?: HarnessWindowApi } = window as { api?: HarnessWindowApi },
    envUrl?: string,
): string {
    const port = win.api?.harnessPort;
    if (typeof port === "number") {
        return `ws://localhost:${port}`;
    }
    if (envUrl !== undefined && envUrl !== "") {
        return envUrl;
    }
    return DEFAULT_HARNESS_URL;
}
