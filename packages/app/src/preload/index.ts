import { contextBridge } from "electron";

/**
 * Read the harness sidecar port from the launch arguments injected by the main
 * process (`--harness-port=<n>`).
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

// simple API to pass along to the renderer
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
