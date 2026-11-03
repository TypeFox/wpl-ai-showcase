import { useHarness } from "../harness/HarnessProvider";

// visible confirmation that the thin client reached the harness server over the
// WebSocket seam (ADR-0017). Renders in BOTH the Electron renderer and the web
// front-end because they mount the same shell.

/** Human-readable label per connection status. */
const STATUS_LABEL = {
    connecting: "Connecting to Harness Server…",
    connected: "Connected to Harness Server ✓",
    disconnected: "Disconnected from Harness Server",
} as const;

/**
 * Renders the live harness connection status as a faint one-liner; the server
 * URL is available on hover.
 */
export function ConnectionStatus(): React.JSX.Element {
    const { status, url } = useHarness();
    return (
        <p
            className="harness-status"
            data-testid="harness-status"
            data-status={status}
            title={url}
        >
            {STATUS_LABEL[status]}
        </p>
    );
}
