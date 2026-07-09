import { type ChildProcess, fork } from "node:child_process";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { app, BrowserWindow } from "electron";

const currentDir = dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);

/** The forked harness sidecar process, so it can be torn down on quit. */
let harnessProcess: ChildProcess | undefined;

/**
 * Spawn the harness server as a localhost sidecar child process (ADR-0017) and
 * resolve with the port it bound to. The renderer reaches the harness ONLY over
 * this WebSocket — never over Electron IPC — so the main process merely forks
 * the server and relays the port. The harness is launched with an ephemeral
 * port (`HARNESS_PORT=0`) and reports the actual bound port back over the fork
 * IPC channel.
 *
 * @returns the port the harness server is listening on
 */
function startHarnessSidecar(): Promise<number> {
    // resolve the harness bin via node resolution so it works from the built app.
    const harnessBin = require.resolve("wpl-harness-server/bin/harness.js");
    return new Promise((resolve, reject) => {
        const child = fork(harnessBin, [], {
            env: { ...process.env, HARNESS_PORT: "0" },
            stdio: ["ignore", "inherit", "inherit", "ipc"],
        });
        harnessProcess = child;

        child.on("message", (message: unknown) => {
            if (
                typeof message === "object" &&
                message !== null &&
                (message as { type?: string }).type === "listening"
            ) {
                resolve((message as { port: number }).port);
            }
        });
        child.on("error", reject);
        child.on("exit", (code) => {
            if (harnessProcess === child) {
                harnessProcess = undefined;
            }
            reject(
                new Error(
                    `harness sidecar exited early with code ${String(code)}`,
                ),
            );
        });
    });
}

/**
 * Create the main application window and load the renderer. In development the
 * renderer is served by electron-vite over HTTP; in production it is loaded
 * from the bundled HTML file. The harness port is passed to the renderer as a
 * launch argument (static config, not an IPC channel) via preload.
 *
 * @param harnessPort the port the harness sidecar is listening on
 */
function createWindow(harnessPort: number): void {
    const window = new BrowserWindow({
        width: 1440,
        height: 900,
        show: false,
        backgroundColor: "#14161a",
        webPreferences: {
            preload: join(currentDir, "../preload/index.mjs"),
            sandbox: false,
            additionalArguments: [`--harness-port=${harnessPort}`],
        },
    });

    window.on("ready-to-show", () => {
        window.show();
    });

    const rendererUrl = process.env["ELECTRON_RENDERER_URL"];
    if (rendererUrl) {
        void window.loadURL(rendererUrl);
    } else {
        void window.loadFile(join(currentDir, "../renderer/index.html"));
    }
}

void app.whenReady().then(async () => {
    const harnessPort = await startHarnessSidecar();
    createWindow(harnessPort);

    // on macOS re-create a window when the dock icon is clicked and none are open.
    app.on("activate", () => {
        if (BrowserWindow.getAllWindows().length === 0) {
            createWindow(harnessPort);
        }
    });
});

// quit when all windows are closed, except on macOS where apps stay resident.
app.on("window-all-closed", () => {
    if (process.platform !== "darwin") {
        app.quit();
    }
});

// tear down the harness sidecar when the app quits.
app.on("before-quit", () => {
    if (harnessProcess !== undefined) {
        harnessProcess.kill();
        harnessProcess = undefined;
    }
});
