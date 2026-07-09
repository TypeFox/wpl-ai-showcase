import { contextBridge } from "electron";

/**
 * Read the harness sidecar port from the launch arguments injected by the main
 * process (`--harness-port=<n>`). This is static configuration, NOT a channel
 * to the harness: the renderer still reaches the harness exclusively over the
 * WebSocket seam (ADR-0017), never over Electron IPC.
 *
 * @returns the port number, or undefined if not provided
 */
function readHarnessPort(): number | undefined {
    const prefix = "--harness-port=";
    for (const arg of process.argv) {
        if (arg.startsWith(prefix)) {
            const port = Number.parseInt(arg.slice(prefix.length), 10);
            return Number.isNaN(port) ? undefined : port;
        }
    }
    return undefined;
}

// the preload script bridges a minimal, explicit API into the renderer. It
// exposes the process versions (diagnostics) and the harness sidecar port so
// the renderer's WebSocket client knows where to connect. The seven AI tools
// never cross this bridge — they stay server-internal behind the WS seam.
const api = {
    versions: {
        electron: process.versions.electron,
        chrome: process.versions.chrome,
        node: process.versions.node,
    },
    harnessPort: readHarnessPort(),
} as const;

export type PreloadApi = typeof api;

contextBridge.exposeInMainWorld("api", api);
