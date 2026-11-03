import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import type { ConnectionStatus as ConnectionStatusValue } from "wpl-harness-client";

// drive the ConnectionStatus component through a fake client whose status we
// control, asserting the visible "connected ✓" confirmation renders. The
// client factory is captured so we can invoke its onStatusChange callback.
let capturedOnStatusChange:
    | ((status: ConnectionStatusValue) => void)
    | undefined;

vi.mock("wpl-harness-client", () => ({
    createHarnessClient: (
        _url: string,
        options: { onStatusChange?: (status: ConnectionStatusValue) => void },
    ) => {
        capturedOnStatusChange = options.onStatusChange;
        return {
            status: "connecting",
            startRun: () => Promise.resolve({ status: "running", tick: 0 }),
            stopRun: () => Promise.resolve({ status: "stopped", tick: 0 }),
            restartRun: () => Promise.resolve({ status: "running", tick: 0 }),
            resetRun: () => Promise.resolve({ status: "running", tick: 0 }),
            getState: () => Promise.resolve({ status: "idle", tick: 0 }),
            setScenario: () => Promise.resolve({ status: "idle", tick: 0 }),
            setSpeed: () => Promise.resolve({ status: "idle", tick: 0 }),
            reseed: () => Promise.resolve({ status: "idle", tick: 0 }),
            requestImprovement: () => Promise.resolve({ reportText: "" }),
            subscribe: () => () => undefined,
            close: () => undefined,
        };
    },
}));

// import after the mock is registered.
const { ConnectionStatus } = await import(
    "../src/renderer/src/components/ConnectionStatus"
);
const { HarnessProvider } = await import(
    "../src/renderer/src/harness/HarnessProvider"
);
const { act } = await import("react");

describe("ConnectionStatus", () => {
    it("shows connecting initially and connected after the client connects", () => {
        render(
            <HarnessProvider>
                <ConnectionStatus />
            </HarnessProvider>,
        );
        const el = screen.getByTestId("harness-status");
        expect(el.getAttribute("data-status")).toBe("connecting");
        expect(el.textContent).toContain("Connecting");

        act(() => {
            capturedOnStatusChange?.("connected");
        });
        expect(el.getAttribute("data-status")).toBe("connected");
        expect(el.textContent).toContain("Connected");
    });
});
