import {
    createContext,
    useContext,
    useEffect,
    useMemo,
    useRef,
    useState,
} from "react";
import {
    createHarnessClient,
    type ConnectionStatus,
    type HarnessClient,
} from "wpl-harness-client";
import type {
    HarnessState,
    RequestImprovementParams,
    ScenarioConfig,
    SpeedConfig,
    WireWorkflowResult,
    WirePolicyDiagnostic,
    WorkflowPhaseName,
} from "wpl-harness-server/protocol";
import type { FeedEntry } from "../shell/activityFeed";
import { resolveHarnessUrl } from "./resolveHarnessUrl";

// the single owner of the harness WebSocket seam for the renderer (ADR-0017).
// The whole shell shares ONE connection through here: the sim tick stream, the
// connection status, and the six-step workflow feed (phase transitions + the
// before/after report). Phase events drive the two-pane auto-switch (ADR-0016);
// consumers read everything via `useHarness`. The AI tool surface never reaches
// this seam — these are the coarse verbs only.

/** The two most recent tick snapshots plus the wall-clock time of the latest. */
export interface TickWindow {
    /** The prior tick's state (equal to `current` before the first tick). */
    readonly prev: HarnessState;
    /** The most recent tick's state. */
    readonly current: HarnessState;
    /** Timestamp (ms) at which `current` arrived, for interpolation. */
    readonly at: number;
}

/** The harness state + verbs shared across the renderer shell. */
export interface HarnessContextValue {
    /** The live connection status. */
    readonly status: ConnectionStatus;
    /** The resolved harness URL the client connected to. */
    readonly url: string;
    /** Whether the sim tick loop is currently live. */
    readonly running: boolean;
    /** The latest tick window, or undefined before the first snapshot arrives. */
    readonly window: TickWindow | undefined;
    /** The latest full state snapshot (carries seed + scenario), if any. */
    readonly state: HarnessState | undefined;
    /** The latest pushed workflow phase, or null before any pass runs. */
    readonly phase: WorkflowPhaseName | null;
    /**
     * Whether an improvement pass is currently in flight, derived from the
     * pushed phase (any phase before the terminal `reported`). Shared so every
     * pane locks its controls together while the scripted pass runs.
     */
    readonly busy: boolean;
    /**
     * The observability lines pushed during improvement passes, oldest first.
     * Feeds the left-panel activity feed so a stalling pass is visible.
     */
    readonly logs: readonly FeedEntry[];
    /**
     * The plan-step model's streamed assistant text for the in-flight pass, or
     * the empty string when none is streaming. Grows token-by-token as
     * `agentDelta` events arrive and resets at the start of each pass; the UI
     * renders it live so the reasoning is visible before the pass completes.
     */
    readonly streamingText: string;
    /**
     * The diagnostics from the most recent restart whose editor draft failed to
     * compile, or null when the last apply succeeded (or none was attempted). The
     * run still restarts on the last-good strategy (ADR-0015); this surfaces to
     * the presenter that the edited draft did not take effect.
     */
    readonly applyError: readonly WirePolicyDiagnostic[] | null;
    start(): void;
    stop(): void;
    /**
     * Restart the run from the pinned seed, retaining the presenter scenario
     * dials (not a reset to defaults). Immediately resumes running.
     *
     * @param policySource when provided, the editor draft is compiled and
     * installed before the restart so DSL edits take effect on the replay. A
     * compile failure keeps the last-good strategy live (ADR-0015) and populates
     * {@link applyError}; the run restarts regardless.
     */
    restart(policySource?: string): void;
    /**
     * Reset the run to its shipped defaults (scenario dials, seed, and strategy)
     * and immediately resume running. Unlike {@link restart}, which retains the
     * presenter's edits, this discards them. Resets only the harness-side values;
     * the editor draft is reset by the caller (see `useSimRun`).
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
    /** Run one scripted six-step improvement pass (ADR-0025). */
    requestImprovement(
        params: RequestImprovementParams,
    ): Promise<WireWorkflowResult>;
    /**
     * Cancel the in-flight improvement pass. The aborted pass resolves its
     * {@link requestImprovement} promise with a cancelled result and an
     * `agentCancelled` event clears the busy state. A no-op when idle.
     */
    cancelImprovement(): void;
}

const HarnessContext = createContext<HarnessContextValue | null>(null);

/** Cap on the activity feed so a long session cannot grow it without bound. */
const MAX_FEED_LINES = 200;

/**
 * Provides the shared harness client to the renderer shell. Opens exactly one
 * WebSocket client for its lifetime, subscribes to the event stream, keeps a
 * sliding window of the last two tick snapshots (so the render loop can
 * interpolate), and tracks the latest workflow phase for the auto-switch.
 */
export function HarnessProvider({
    children,
}: {
    readonly children: React.ReactNode;
}): React.JSX.Element {
    const url = resolveHarnessUrl(undefined, import.meta.env.VITE_HARNESS_URL);
    const [status, setStatus] = useState<ConnectionStatus>("connecting");
    const [running, setRunning] = useState(false);
    const [window, setWindow] = useState<TickWindow | undefined>(undefined);
    const [state, setState] = useState<HarnessState | undefined>(undefined);
    const [phase, setPhase] = useState<WorkflowPhaseName | null>(null);
    const [logs, setLogs] = useState<readonly FeedEntry[]>([]);
    const [streamingText, setStreamingText] = useState("");
    const [applyError, setApplyError] = useState<
        readonly WirePolicyDiagnostic[] | null
    >(null);

    // the client is held in a ref so the control verbs can reach it without
    // re-running the connection effect; the effect owns its full lifecycle.
    const clientRef = useRef<HarnessClient | null>(null);

    useEffect(() => {
        const client = createHarnessClient(url, {
            onStatusChange: (next) => {
                setStatus(next);
                if (next === "connected") {
                    // load the current frame so the sim shows its initial
                    // state before (or without) a run producing ticks. A
                    // failure here surfaces as the disconnected status instead.
                    void client
                        .getState()
                        .then((initial) => {
                            setRunning(initial.status === "running");
                            setState(initial);
                            setWindow(
                                (prevWindow) =>
                                    prevWindow ?? {
                                        prev: initial,
                                        current: initial,
                                        at: performance.now(),
                                    },
                            );
                        })
                        .catch(() => {});
                }
            },
        });
        clientRef.current = client;
        const unsubscribe = client.subscribe((event) => {
            // `tick` carries sim state; `workflow` carries a phase transition
            // that drives the two-pane auto-switch (ADR-0016).
            if (event.kind === "tick") {
                setRunning(event.state.status === "running");
                setState(event.state);
                setWindow((prevWindow) => ({
                    prev: prevWindow?.current ?? event.state,
                    current: event.state,
                    at: performance.now(),
                }));
                return;
            }
            if (event.kind === "workflow") {
                setPhase(event.phase);
                return;
            }
            if (event.kind === "agentDelta") {
                // append the streamed chunk so the reasoning renders live.
                setStreamingText((prev) => prev + event.text);
                return;
            }
            if (event.kind === "agentCancelled") {
                // the pass was cancelled: the terminal `reported` phase (sent
                // alongside) clears busy; freeze the streamed text where it stood.
                return;
            }
            if (event.kind === "log") {
                // append to the activity feed, capped so a long session can't
                // grow the feed without bound.
                setLogs((prev) => [...prev, event].slice(-MAX_FEED_LINES));
            }
        });
        return () => {
            unsubscribe();
            client.close();
            clientRef.current = null;
        };
    }, [url]);

    const value = useMemo<HarnessContextValue>(() => {
        // apply a control-verb result to the running/state mirrors.
        const applyState = (next: HarnessState): void => {
            setRunning(next.status === "running");
            setState(next);
        };
        // a pass is in flight from the first pushed phase until the terminal
        // `reported` phase — the shared lock signal for every pane.
        const busy = phase !== null && phase !== "reported";
        return {
            status,
            url,
            running,
            window,
            state,
            phase,
            busy,
            logs,
            streamingText,
            applyError,
            start: () => {
                void clientRef.current?.startRun().then(applyState);
            },
            stop: () => {
                void clientRef.current?.stopRun().then(applyState);
            },
            restart: (policySource) => {
                const client = clientRef.current;
                if (client === null || client === undefined) {
                    return;
                }
                // a plain restart (no draft) just replays the last-good strategy.
                if (policySource === undefined) {
                    void client.restartRun().then(applyState);
                    return;
                }
                // apply the editor draft first so DSL edits take effect on the
                // replay. On a compile failure the last-good strategy stays live
                // (ADR-0015); we surface the diagnostics but still restart.
                void client
                    .applyPolicy({ dsl: policySource })
                    .then((result) => {
                        setApplyError(result.ok ? null : result.diagnostics);
                        return client.restartRun();
                    })
                    .then(applyState);
            },
            reset: () => {
                void clientRef.current?.resetRun().then(applyState);
            },
            reseed: () => {
                void clientRef.current?.reseed().then((next) => {
                    setState(next);
                    // an idle reseed rebuilds the initial frame without a
                    // tick, so show the new layout directly.
                    if (next.status === "idle") {
                        setWindow({
                            prev: next,
                            current: next,
                            at: performance.now(),
                        });
                    }
                });
            },
            setScenario: (config) => {
                // apply the staged dials, then restart so changes to robots,
                // chargers, etc. take effect immediately (the "Apply" button
                // implies a restart — see PresenterControls).
                const client = clientRef.current;
                if (client === null) {
                    return;
                }
                void client
                    .setScenario(config)
                    .then(() => client.restartRun())
                    .then(applyState);
            },
            setSpeed: (config) => {
                void clientRef.current?.setSpeed(config).then(setState);
            },
            requestImprovement: async (params) => {
                const client = clientRef.current;
                if (client === null) {
                    throw new Error("harness client is not connected");
                }
                // reset the live streamed text so this pass starts clean; deltas
                // for the pass then grow it token-by-token off the event stream.
                setStreamingText("");
                const result = await client.requestImprovement(params);
                // stamp the finish time so the feed can show when the pass ended.
                const finished = { ...result, finishedAt: Date.now() };
                setLogs((prev) => [...prev, finished].slice(-MAX_FEED_LINES));
                return result;
            },
            cancelImprovement: () => {
                // fire-and-forget: the ack is immediate and the cancellation is
                // confirmed by the `agentCancelled`/`reported` events, which clear
                // the busy state. Swallow errors (e.g. disconnected) — a cancel
                // that can't be sent leaves the pass to finish on its own.
                void clientRef.current?.cancelImprovement().catch(() => {});
            },
        };
    }, [
        status,
        url,
        running,
        window,
        state,
        phase,
        logs,
        streamingText,
        applyError,
    ]);

    return (
        <HarnessContext.Provider value={value}>
            {children}
        </HarnessContext.Provider>
    );
}

/**
 * Read the shared harness context. Throws if used outside a
 * {@link HarnessProvider} so a wiring mistake fails loudly.
 *
 * @returns the shared harness state + verbs.
 */
export function useHarness(): HarnessContextValue {
    const value = useContext(HarnessContext);
    if (value === null) {
        throw new Error("useHarness must be used within a HarnessProvider");
    }
    return value;
}
