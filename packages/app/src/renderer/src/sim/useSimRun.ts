import { useEffect, useRef, useState } from "react";
import {
    createHarnessClient,
    type ConnectionStatus,
    type HarnessClient,
} from "wpl-harness-client";
import type {
    HarnessState,
    ScenarioConfig,
    SpeedConfig,
} from "wpl-harness-server/protocol";
import { resolveHarnessUrl } from "../harness/resolveHarnessUrl";

/** The two most recent tick snapshots plus the wall-clock time of the latest. */
export interface TickWindow {
    /** The prior tick's state (equal to `current` before the first tick). */
    readonly prev: HarnessState;
    /** The most recent tick's state. */
    readonly current: HarnessState;
    /** Timestamp (ms) at which `current` arrived, for interpolation. */
    readonly at: number;
}

/** What {@link useSimRun} exposes to the sim view. */
export interface SimRun {
    readonly connection: ConnectionStatus;
    readonly running: boolean;
    /** The latest tick window, or undefined before the first snapshot arrives. */
    readonly window: TickWindow | undefined;
    /** The latest full state snapshot (carries seed + scenario), if any. */
    readonly state: HarnessState | undefined;
    start(): void;
    stop(): void;
    /**
     * Restart the run from the pinned seed, retaining the presenter scenario
     * dials (not a reset to defaults). Immediately resumes running.
     */
    restart(): void;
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
 * React hook owning a harness client dedicated to driving and observing the
 * simulation. It subscribes to the tick stream, keeps a sliding window of the
 * last two snapshots (so the render loop can interpolate), and exposes
 * start/stop control. The AI tools never cross this seam (ADR-0017); this is the
 * coarse control surface only.
 *
 * @returns the current sim run handle
 */
export function useSimRun(): SimRun {
    const [connection, setConnection] =
        useState<ConnectionStatus>("connecting");
    const [running, setRunning] = useState(false);
    const [window, setWindow] = useState<TickWindow | undefined>(undefined);
    const [state, setState] = useState<HarnessState | undefined>(undefined);
    const clientRef = useRef<HarnessClient | undefined>(undefined);
    const url = resolveHarnessUrl(undefined, import.meta.env.VITE_HARNESS_URL);

    useEffect(() => {
        const client = createHarnessClient(url, {
            onStatusChange: setConnection,
        });
        clientRef.current = client;

        const unsubscribe = client.subscribe((event) => {
            // only `tick` events carry sim state; `workflow` phase events drive
            // the two-pane auto-switch and are handled elsewhere (48a.2).
            if (event.kind !== "tick") {
                return;
            }
            setRunning(event.state.status === "running");
            setState(event.state);
            setWindow((prevWindow) => ({
                prev: prevWindow?.current ?? event.state,
                current: event.state,
                at: performance.now(),
            }));
        });

        return () => {
            unsubscribe();
            client.close();
            clientRef.current = undefined;
        };
    }, [url]);

    return {
        connection,
        running,
        window,
        state,
        start: () => {
            void clientRef.current?.startRun().then((next) => {
                setRunning(next.status === "running");
                setState(next);
            });
        },
        stop: () => {
            void clientRef.current?.stopRun().then((next) => {
                setRunning(next.status === "running");
                setState(next);
            });
        },
        restart: () => {
            void clientRef.current?.restartRun().then((next) => {
                setRunning(next.status === "running");
                setState(next);
            });
        },
        reseed: () => {
            void clientRef.current?.reseed().then((next) => {
                setState(next);
            });
        },
        setScenario: (config) => {
            void clientRef.current?.setScenario(config).then((next) => {
                setState(next);
            });
        },
        setSpeed: (config) => {
            void clientRef.current?.setSpeed(config).then((next) => {
                setState(next);
            });
        },
    };
}
