import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

// capture requestImprovement calls and control its resolution, so we can assert
// the "ask the agent" input fires the verb with the live editor draft and that
// the input locks while a pass runs (48a.4). A deferred lets a test hold the
// pass "in flight" to observe the disabled/running state.
interface ImprovementCall {
    readonly request: string;
    readonly policySource: string;
}
let calls: ImprovementCall[] = [];
let deferredReject: ((cause: unknown) => void) | undefined;
let deferredResolve: ((result: { reportText: string }) => void) | undefined;

vi.mock("wpl-harness-client", () => ({
    createHarnessClient: () => ({
        status: "connected",
        startRun: () => Promise.resolve({ status: "running", tick: 0 }),
        stopRun: () => Promise.resolve({ status: "stopped", tick: 0 }),
        restartRun: () => Promise.resolve({ status: "running", tick: 0 }),
        getState: () => Promise.resolve({ status: "idle", tick: 0 }),
        setScenario: () => Promise.resolve({ status: "idle", tick: 0 }),
        setSpeed: () => Promise.resolve({ status: "idle", tick: 0 }),
        reseed: () => Promise.resolve({ status: "idle", tick: 0 }),
        requestImprovement: (params: ImprovementCall) => {
            calls.push(params);
            return new Promise((resolve, reject) => {
                deferredResolve = resolve;
                deferredReject = reject;
            });
        },
        subscribe: () => () => undefined,
        close: () => undefined,
    }),
}));

const { LeftPanel } = await import("../src/renderer/src/components/LeftPanel");
const { HarnessProvider } = await import(
    "../src/renderer/src/harness/HarnessProvider"
);
const { PolicyProvider } = await import(
    "../src/renderer/src/shell/policySource"
);
const { DEFAULT_POLICY } = await import(
    "../src/renderer/src/shell/defaultPolicy"
);

function renderPanel(): void {
    render(
        <HarnessProvider>
            <PolicyProvider>
                <LeftPanel />
            </PolicyProvider>
        </HarnessProvider>,
    );
}

afterEach(() => {
    calls = [];
    deferredResolve = undefined;
    deferredReject = undefined;
});

describe("LeftPanel ask-agent input", () => {
    it("disables submit until the request is non-empty", () => {
        renderPanel();
        const submit = screen.getByTestId(
            "ask-agent-submit",
        ) as HTMLButtonElement;
        expect(submit.disabled).toBe(true);

        fireEvent.change(screen.getByTestId("ask-agent-input"), {
            target: { value: "  " },
        });
        expect(submit.disabled).toBe(true);

        fireEvent.change(screen.getByTestId("ask-agent-input"), {
            target: { value: "improve delivery" },
        });
        expect(submit.disabled).toBe(false);
    });

    it("fires requestImprovement with the trimmed request and default policy source", async () => {
        renderPanel();
        fireEvent.change(screen.getByTestId("ask-agent-input"), {
            target: { value: "  improve delivery  " },
        });
        fireEvent.click(screen.getByTestId("ask-agent-submit"));

        await waitFor(() => expect(calls).toHaveLength(1));
        expect(calls[0]).toEqual({
            request: "improve delivery",
            policySource: DEFAULT_POLICY,
        });
    });

    it("locks the input while a pass runs and clears the request on success", async () => {
        renderPanel();
        const input = screen.getByTestId(
            "ask-agent-input",
        ) as HTMLTextAreaElement;
        fireEvent.change(input, { target: { value: "improve delivery" } });
        fireEvent.click(screen.getByTestId("ask-agent-submit"));

        // in flight: input disabled, button shows the running label.
        await waitFor(() => expect(input.disabled).toBe(true));
        expect(screen.getByTestId("ask-agent-submit").textContent).toBe(
            "Running…",
        );

        deferredResolve?.({ reportText: "before/after" });
        await waitFor(() => expect(input.value).toBe(""));
        expect(input.disabled).toBe(false);
    });

    it("surfaces an error and retains the request when the pass fails", async () => {
        renderPanel();
        const input = screen.getByTestId(
            "ask-agent-input",
        ) as HTMLTextAreaElement;
        fireEvent.change(input, { target: { value: "improve delivery" } });
        fireEvent.click(screen.getByTestId("ask-agent-submit"));

        await waitFor(() => expect(input.disabled).toBe(true));
        deferredReject?.(new Error("harness exploded"));

        await waitFor(() =>
            expect(screen.getByRole("alert").textContent).toContain(
                "harness exploded",
            ),
        );
        // the request is retained so the failed pass can be retried.
        expect(input.value).toBe("improve delivery");
        expect(input.disabled).toBe(false);
    });

    it("submits on Cmd/Ctrl+Enter", async () => {
        renderPanel();
        const input = screen.getByTestId("ask-agent-input");
        fireEvent.change(input, { target: { value: "improve delivery" } });
        fireEvent.keyDown(input, { key: "Enter", metaKey: true });

        await waitFor(() => expect(calls).toHaveLength(1));
        expect(calls[0]?.request).toBe("improve delivery");
    });
});
