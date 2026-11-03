import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ApplyPolicyResult } from "wpl-harness-server/protocol";

// the presenter Restart must compile+install the current editor draft before
// replaying the run so DSL edits take effect (the edit-then-restart loop). We
// capture the applyPolicy call + the verb order and control the apply result so
// we can assert the draft is pushed and a compile failure surfaces inline while
// the run still restarts on the last-good strategy (ADR-0015).
let applyCalls: string[] = [];
let verbOrder: string[] = [];
let applyResult: ApplyPolicyResult = { ok: true };

// a state snapshot complete enough for SimView + PresenterControls to render
// (every effective-scenario dial resolved), so the dial inputs stay controlled.
const STATE = {
    status: "running",
    tick: 0,
    robots: [],
    inbound: [],
    putAway: 0,
    storage: [],
    delivered: 0,
    expired: 0,
    totalFulfillmentLatency: 0,
    seed: 1,
    tickIntervalMs: 250,
    scenario: {
        robotCount: 3,
        chargerCount: 1,
        batteryDrainPerTick: 1,
        chargePerTick: 5,
        storageCapacity: 4,
        orderTtlTicks: 100,
        orderCount: 5,
        storageContainerCount: 4,
        carryCapacity: 1,
        recomputePathAfterTicks: 5,
    },
};

vi.mock("wpl-harness-client", () => ({
    createHarnessClient: (
        _url: string,
        options?: { onStatusChange?: (status: string) => void },
    ) => {
        // drive the provider to "connected" so the sim controls are interactive.
        // deferred to a microtask so it fires AFTER createHarnessClient returns,
        // matching the real client's socket-open timing (the provider's status
        // handler calls back into the returned client, which must exist first).
        void Promise.resolve().then(() =>
            options?.onStatusChange?.("connected"),
        );
        return {
            status: "connected",
            startRun: () => Promise.resolve(STATE),
            stopRun: () => Promise.resolve({ ...STATE, status: "stopped" }),
            restartRun: () => {
                verbOrder.push("restartRun");
                return Promise.resolve(STATE);
            },
            resetRun: () => Promise.resolve(STATE),
            getState: () => Promise.resolve(STATE),
            setScenario: () => Promise.resolve(STATE),
            setSpeed: () => Promise.resolve(STATE),
            reseed: () => Promise.resolve(STATE),
            applyPolicy: (params: { dsl: string }) => {
                verbOrder.push("applyPolicy");
                applyCalls.push(params.dsl);
                return Promise.resolve(applyResult);
            },
            requestImprovement: () => Promise.resolve({ reportText: "" }),
            subscribe: () => () => undefined,
            close: () => undefined,
        };
    },
}));

const { SimView } = await import("../src/renderer/src/components/SimView");
const { HarnessProvider } = await import(
    "../src/renderer/src/harness/HarnessProvider"
);
const { PolicyProvider, usePolicySource } = await import(
    "../src/renderer/src/shell/policySource"
);
const { useSimRun } = await import("../src/renderer/src/sim/useSimRun");

// a thin harness: seed the shared draft with a known edit, then render the real
// SimView wired through the real useSimRun so its Restart pushes that draft.
function Harness({ draft }: { readonly draft: string }): React.JSX.Element {
    const { setPolicySource } = usePolicySource();
    const simRun = useSimRun();
    return (
        <>
            <button
                type="button"
                data-testid="seed-draft"
                onClick={() => setPolicySource(draft)}
            >
                seed
            </button>
            <SimView simRun={simRun} />
        </>
    );
}

function renderSim(draft: string): void {
    render(
        <HarnessProvider>
            <PolicyProvider>
                <Harness draft={draft} />
            </PolicyProvider>
        </HarnessProvider>,
    );
}

afterEach(() => {
    applyCalls = [];
    verbOrder = [];
    applyResult = { ok: true };
});

describe("SimView Restart applies the editor draft", () => {
    it("compiles+installs the current draft, then restarts", async () => {
        renderSim("policy Edited {}");
        fireEvent.click(screen.getByTestId("seed-draft"));

        // wait for the connection to land so the control is interactive.
        const restart = screen.getByTestId(
            "sim-restart-button",
        ) as HTMLButtonElement;
        await waitFor(() => expect(restart.disabled).toBe(false));
        fireEvent.click(restart);

        await waitFor(() => expect(applyCalls).toEqual(["policy Edited {}"]));
        // the draft must be applied BEFORE the replay so it takes effect.
        expect(verbOrder).toEqual(["applyPolicy", "restartRun"]);
        // a clean apply surfaces no error banner.
        expect(screen.queryByTestId("sim-apply-error")).toBeNull();
    });

    it("surfaces a compile error inline and still restarts on last-good", async () => {
        applyResult = {
            ok: false,
            diagnostics: [
                { message: "unexpected token", line: 2, character: 4 },
            ],
        };
        renderSim("not valid wpl");
        fireEvent.click(screen.getByTestId("seed-draft"));

        // wait for the connection to land so the control is interactive.
        const restart = screen.getByTestId(
            "sim-restart-button",
        ) as HTMLButtonElement;
        await waitFor(() => expect(restart.disabled).toBe(false));
        fireEvent.click(restart);

        // the run still restarts (last-good stays live, ADR-0015)...
        await waitFor(() =>
            expect(verbOrder).toEqual(["applyPolicy", "restartRun"]),
        );
        // ...and the presenter sees why the draft did not take effect, with the
        // diagnostic's 1-based line.
        await waitFor(() =>
            expect(screen.getByTestId("sim-apply-error").textContent).toContain(
                "line 3: unexpected token",
            ),
        );
    });
});
