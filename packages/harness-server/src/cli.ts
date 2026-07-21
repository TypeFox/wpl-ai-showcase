import { startHarnessServer } from "./server.js";
import "@dotenvx/dotenvx/config";

/**
 * Standalone entrypoint for the harness server. Reads `HARNESS_PORT` from the
 * environment (falling back to an OS-assigned ephemeral port), starts the
 * server, and logs the bound URL. When launched as a forked child (Electron's
 * sidecar path), it also reports the bound port to its parent over the fork IPC
 * channel via `process.send`, so the parent can hand it to the renderer.
 */
export async function runCli(): Promise<void> {
    // verify port
    const envPort = process.env["HARNESS_PORT"];
    const port = envPort === undefined ? 0 : Number.parseInt(envPort, 10);
    if (Number.isNaN(port)) {
        throw new Error(`invalid HARNESS_PORT: ${String(envPort)}`);
    }

    // verify api key is present
    if (!process.env["ANTHROPIC_API_KEY"]) {
        throw new Error("Missing ANTHROPIC_API_KEY in environment");
    } else {
        console.log("Anthropic API key detected in environment");
    }

    const server = await startHarnessServer({ port });
    // the standalone process logs its bound URL to stdout for the operator.
    console.log(`harness listening on ws://localhost:${server.port}`);

    // report the port to the parent when running as a forked sidecar.
    if (typeof process.send === "function") {
        process.send({ type: "listening", port: server.port });
    }

    // keep the process alive and shut down cleanly on termination signals.
    let shuttingDown = false;
    const shutdown = (): void => {
        // ignore repeat signals so a second Ctrl-C doesn't start a second close.
        if (shuttingDown) {
            return;
        }
        shuttingDown = true;

        // failsafe: if the graceful close hangs for any reason, force exit so
        // the operator never has to reach for kill -9.
        const forceExit = setTimeout(() => {
            process.exit(1);
        }, 2000);
        forceExit.unref();

        void server.close().finally(() => {
            clearTimeout(forceExit);
            process.exit(0);
        });
    };
    process.on("SIGINT", shutdown);
    process.on("SIGTERM", shutdown);
}
