import type { ConnectionStatus } from "wpl-harness-client";
import type {
    HarnessState,
    ScenarioConfig,
    SpeedConfig,
    WirePolicyDiagnostic,
} from "wpl-harness-server/protocol";
import { type TickWindow, useHarness } from "../harness/HarnessProvider";
import { DEFAULT_POLICY } from "../shell/defaultPolicy";
import { usePolicySource } from "../shell/policySource";

export type { TickWindow };

/** What {@link useSimRun} exposes to the sim view. */
export interface SimRun {
    readonly connection: ConnectionStatus;
    readonly running: boolean;
    /**
     * Whether an AI improvement pass is in flight. The sim controls lock while
     * a pass runs since it restarts the sim + applies the edited policy.
     */
    readonly busy: boolean;
    /** The latest tick window, or undefined before the first snapshot arrives. */
    readonly window: TickWindow | undefined;
    /** The latest full state snapshot (carries seed + scenario), if any. */
    readonly state: HarnessState | undefined;
    /**
     * The diagnostics from the most recent restart whose editor draft failed to
     * compile, or null when it compiled clean (or none was attempted). The sim
     * still restarts on the last-good strategy (ADR-0015); this lets the view
     * tell the presenter that the edited draft did not take effect.
     */
    readonly applyError: readonly WirePolicyDiagnostic[] | null;
    start(): void;
    stop(): void;
    /**
     * Restart the run from the pinned seed, retaining the presenter scenario
     * dials (not a reset to defaults). Compiles and installs the current editor
     * draft first so DSL edits take effect on the replay — a compile failure
     * keeps the last-good strategy live and populates {@link applyError}.
     * Immediately resumes running.
     */
    restart(): void;
    /**
     * Reset the run to its shipped defaults — scenario dials, seed, harness
     * strategy, AND the editor policy draft — then resume running. This is the
     * full "start over" that {@link restart} deliberately is not.
     */
    reset(): void;
    /**
     * Re-roll the pinned workload seed (ADR-0011). Presenter-only — the AI tool
     * surface never reaches this seam.
     */
    reseed(): void;
    /** Update the presenter scenario dials; takes effect on the next start. */
    setScenario(config: ScenarioConfig): void;
    /** Update the presenter speed (tick interval); takes effect on the next restart. */
    setSpeed(config: SpeedConfig): void;
}

/**
 * The sim-facing view of the shared harness client (see {@link useHarness}).
 * The single client is owned by the `HarnessProvider` so the sim, the metrics
 * overlay, the connection status, and the workflow feed all read one connection
 * (ADR-0017). This hook projects that shared state onto the {@link SimRun}
 * shape the sim view consumes.
 *
 * @returns the current sim run handle
 */
export function useSimRun(): SimRun {
    const harness = useHarness();
    const { policySource, setPolicySource } = usePolicySource();
    return {
        connection: harness.status,
        running: harness.running,
        busy: harness.busy,
        window: harness.window,
        state: harness.state,
        applyError: harness.applyError,
        start: harness.start,
        stop: harness.stop,
        // restart compiles+installs the current editor draft before replaying so
        // DSL edits made in the Policy Editor take effect on restart — the core
        // edit-then-restart-to-see-the-result loop.
        restart: () => harness.restart(policySource),
        reset: () => {
            // reset the on-screen program alongside the harness so the editor
            // draft matches the strategy the harness resets to.
            setPolicySource(DEFAULT_POLICY);
            harness.reset();
        },
        reseed: harness.reseed,
        setScenario: harness.setScenario,
        setSpeed: harness.setSpeed,
    };
}
