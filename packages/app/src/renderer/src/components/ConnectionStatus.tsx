import { useHarnessConnection } from "../harness/useHarnessConnection";

// visible confirmation that the thin client reached the harness server over the
// WebSocket seam (ADR-0017). Renders in BOTH the Electron renderer and the web
// front-end because they mount the same shell.

/** Human-readable label per connection status. */
const STATUS_LABEL = {
    connecting: "connecting…",
    connected: "connected ✓",
    disconnected: "disconnected",
} as const;

/**
 * Renders the live harness connection status. This is the tracer's acceptance
 * signal: when the seam works, the page shows "connected ✓".
 */
export function ConnectionStatus(): React.JSX.Element {
    const { status, url } = useHarnessConnection();
    return (
        <p
            className="harness-status"
            data-testid="harness-status"
            data-status={status}
        >
            Harness: {STATUS_LABEL[status]}
            <br />
            <small>{url}</small>
        </p>
    );
}
