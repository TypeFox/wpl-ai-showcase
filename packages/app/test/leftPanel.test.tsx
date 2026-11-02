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
interface ImprovementResult {
    readonly reportText: string;
    readonly applied?: boolean;
    readonly editedSource?: string;
}
let calls: ImprovementCall[] = [];
let deferredReject: ((cause: unknown) => void) | undefined;
let deferredResolve: ((result: ImprovementResult) => void) | undefined;
let cancelCalls = 0;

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
        cancelImprovement: () => {
            cancelCalls += 1;
            return Promise.resolve({ cancelling: true });
        },
        subscribe: () => () => undefined,
        close: () => undefined,
    }),
}));

const { LeftPanel } = await import("../src/renderer/src/components/LeftPanel");
const { HarnessProvider } = await import(
    "../src/renderer/src/harness/HarnessProvider"
);
const { PolicyProvider, usePolicySource } = await import(
    "../src/renderer/src/shell/policySource"
);
const { DEFAULT_POLICY } = await import(
    "../src/renderer/src/shell/defaultPolicy"
);

// surfaces the shared working-draft so tests can assert the write-back: the
// editor view (not rendered here) watches the same draft, so observing it is
// equivalent to observing what would land in the Monaco model.
function DraftProbe(): React.JSX.Element {
    const { policySource } = usePolicySource();
    return <span data-testid="draft-probe">{policySource}</span>;
}

// submit the request the way a user does: plain Enter in the input.
function pressEnter(): void {
    fireEvent.keyDown(screen.getByTestId("ask-agent-input"), { key: "Enter" });
}

function renderPanel(): void {
    render(
        <HarnessProvider>
            <PolicyProvider>
                <LeftPanel />
                <DraftProbe />
            </PolicyProvider>
        </HarnessProvider>,
    );
}

afterEach(() => {
    calls = [];
    deferredResolve = undefined;
    deferredReject = undefined;
    cancelCalls = 0;
});

describe("LeftPanel ask-agent input", () => {
    it("does not submit a blank request", () => {
        renderPanel();
        fireEvent.change(screen.getByTestId("ask-agent-input"), {
            target: { value: "  " },
        });
        pressEnter();
        expect(calls).toHaveLength(0);
    });

    it("fires requestImprovement with the trimmed request and default policy source", async () => {
        renderPanel();
        fireEvent.change(screen.getByTestId("ask-agent-input"), {
            target: { value: "  improve delivery  " },
        });
        pressEnter();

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
        pressEnter();

        // in flight: input disabled and a Cancel control appears.
        await waitFor(() => expect(input.disabled).toBe(true));
        expect(screen.getByTestId("ask-agent-cancel").textContent).toBe(
            "Cancel",
        );

        deferredResolve?.({ reportText: "before/after" });
        await waitFor(() => expect(input.value).toBe(""));
        expect(input.disabled).toBe(false);
        // Cancel goes away once the pass completes.
        expect(screen.queryByTestId("ask-agent-cancel")).toBeNull();
    });

    it("the Cancel control cancels the in-flight pass", async () => {
        renderPanel();
        const input = screen.getByTestId(
            "ask-agent-input",
        ) as HTMLTextAreaElement;
        fireEvent.change(input, { target: { value: "improve delivery" } });
        pressEnter();

        const cancel = await screen.findByTestId("ask-agent-cancel");
        fireEvent.click(cancel);
        expect(cancelCalls).toBe(1);

        // the pass resolves (cancelled) and the Cancel control goes away.
        deferredResolve?.({ reportText: "cancelled" });
        await waitFor(() =>
            expect(screen.queryByTestId("ask-agent-cancel")).toBeNull(),
        );
    });

    it("adopts the AI's edited source into the shared draft on a successful apply", async () => {
        renderPanel();
        const probe = screen.getByTestId("draft-probe");
        expect(probe.textContent).toBe(DEFAULT_POLICY);

        fireEvent.change(screen.getByTestId("ask-agent-input"), {
            target: { value: "improve delivery" },
        });
        pressEnter();
        await waitFor(() => expect(calls).toHaveLength(1));

        deferredResolve?.({
            reportText: "before/after",
            applied: true,
            editedSource: "policy Edited {}",
        });

        // the editor view watches this draft, so this is the write-back landing.
        await waitFor(() => expect(probe.textContent).toBe("policy Edited {}"));
    });

    it("leaves the editor untouched when the apply is blocked", async () => {
        renderPanel();
        const probe = screen.getByTestId("draft-probe");

        fireEvent.change(screen.getByTestId("ask-agent-input"), {
            target: { value: "improve delivery" },
        });
        pressEnter();
        await waitFor(() => expect(calls).toHaveLength(1));

        // a blocked apply carries no editedSource (the previous policy keeps
        // running, ADR-0015); the draft must stay as the user's seed.
        deferredResolve?.({ reportText: "blocked", applied: false });

        // the request clears on resolve; wait for that, then assert the draft
        // never moved off the seed.
        const input = screen.getByTestId(
            "ask-agent-input",
        ) as HTMLTextAreaElement;
        await waitFor(() => expect(input.value).toBe(""));
        expect(probe.textContent).toBe(DEFAULT_POLICY);
    });

    it("surfaces an error and retains the request when the pass fails", async () => {
        renderPanel();
        const input = screen.getByTestId(
            "ask-agent-input",
        ) as HTMLTextAreaElement;
        fireEvent.change(input, { target: { value: "improve delivery" } });
        pressEnter();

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

    it("shows a transient busy spinner while a pass runs and removes it on completion", async () => {
        renderPanel();
        // no spinner before a pass starts.
        expect(screen.queryByTestId("workflow-log-busy")).toBeNull();

        fireEvent.change(screen.getByTestId("ask-agent-input"), {
            target: { value: "improve delivery" },
        });
        pressEnter();

        // in flight: the transient busy row appears.
        await waitFor(() =>
            expect(screen.queryByTestId("workflow-log-busy")).not.toBeNull(),
        );

        deferredResolve?.({ reportText: "before/after" });

        // completed: the busy row is gone (never persisted in the feed history).
        await waitFor(() =>
            expect(screen.queryByTestId("workflow-log-busy")).toBeNull(),
        );
    });

    it("submits on Enter", async () => {
        renderPanel();
        const input = screen.getByTestId("ask-agent-input");
        fireEvent.change(input, { target: { value: "improve delivery" } });
        fireEvent.keyDown(input, { key: "Enter" });

        await waitFor(() => expect(calls).toHaveLength(1));
        expect(calls[0]?.request).toBe("improve delivery");
    });

    it("does not submit on Shift+Enter (inserts a newline instead)", () => {
        renderPanel();
        const input = screen.getByTestId("ask-agent-input");
        fireEvent.change(input, { target: { value: "improve delivery" } });
        fireEvent.keyDown(input, { key: "Enter", shiftKey: true });
        expect(calls).toHaveLength(0);
    });

    it("does not submit while an IME composition is active", () => {
        renderPanel();
        const input = screen.getByTestId("ask-agent-input");
        fireEvent.change(input, { target: { value: "improve delivery" } });
        fireEvent.keyDown(input, { key: "Enter", isComposing: true });
        expect(calls).toHaveLength(0);
    });
});
