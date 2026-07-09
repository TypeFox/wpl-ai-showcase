import { useEffect, useRef, useState } from "react";
import {
    createHarnessClient,
    type ConnectionStatus,
    type HarnessClient,
} from "wpl-harness-client";
import type { HarnessState } from "wpl-harness-server/protocol";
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
    start(): void;
    stop(): void;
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
    const clientRef = useRef<HarnessClient | undefined>(undefined);
    const url = resolveHarnessUrl(undefined, import.meta.env.VITE_HARNESS_URL);

    useEffect(() => {
        const client = createHarnessClient(url, {
            onStatusChange: setConnection,
        });
        clientRef.current = client;

        const unsubscribe = client.subscribe((event) => {
            setRunning(event.state.status === "running");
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
        start: () => {
            void clientRef.current?.startRun().then((state) => {
                setRunning(state.status === "running");
            });
        },
        stop: () => {
            void clientRef.current?.stopRun().then((state) => {
                setRunning(state.status === "running");
            });
        },
    };
}
