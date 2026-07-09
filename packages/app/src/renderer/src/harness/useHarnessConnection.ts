import { useEffect, useState } from "react";
import { createHarnessClient, type ConnectionStatus } from "wpl-harness-client";
import { resolveHarnessUrl } from "./resolveHarnessUrl";

/**
 * React hook that opens the shared harness WebSocket client and tracks the
 * connection status for display. On connect it issues a `getState` to confirm
 * the round-trip works, then tears the client down on unmount.
 *
 * @returns the current connection status and the resolved URL it connected to
 */
export function useHarnessConnection(): {
    status: ConnectionStatus;
    url: string;
} {
    const [status, setStatus] = useState<ConnectionStatus>("connecting");
    const url = resolveHarnessUrl(undefined, import.meta.env.VITE_HARNESS_URL);

    useEffect(() => {
        const client = createHarnessClient(url, {
            onStatusChange: (next) => {
                setStatus(next);
                // confirm the request/response round-trip once connected.
                if (next === "connected") {
                    void client.getState();
                }
            },
        });
        return () => {
            client.close();
        };
    }, [url]);

    return { status, url };
}
