import { useEffect, useRef, useState } from "react";
import type { SimRun } from "../sim/useSimRun";
import { interpolateRobots, type RobotView } from "../sim/simRender";
import { WebGpuSimRenderer } from "../sim/webgpuRenderer";
import { PresenterControls } from "./PresenterControls";

// the 3D simulation view: a WebGPU isometric render of the quantized grid and
// the robots (ADR-0007). The discrete tick snapshots arrive over the harness
// seam; this view interpolates between the last two ticks each animation frame
// so motion looks continuous, and exposes a Run/Pause control. It degrades
// gracefully (a status label, no throw) wherever WebGPU is unavailable.

type GpuStatus = "initializing" | "ready" | "unavailable" | "error";

const STATUS_LABEL: Record<GpuStatus, string> = {
    initializing: "Initializing WebGPU…",
    ready: "WebGPU ready",
    unavailable: "WebGPU unavailable in this environment",
    error: "WebGPU initialization failed",
};

/** Fallback tick duration (ms) before the first snapshot carries the real one. */
const DEFAULT_TICK_DURATION_MS = 250;

/**
 * The presenter speed presets as tick-interval multipliers of the 1x baseline
 * ({@link DEFAULT_TICK_DURATION_MS}). A smaller interval runs the sim faster, so
 * a 2x label maps to half the interval. Applied live — the running sim changes
 * pace immediately, no restart needed.
 */
const SPEED_PRESETS: readonly {
    readonly label: string;
    readonly factor: number;
}[] = [
    { label: "0.5x", factor: 2 },
    { label: "1x", factor: 1 },
    { label: "2x", factor: 0.5 },
    { label: "4x", factor: 0.25 },
];

/**
 * The 3D simulation view. Mounts a WebGPU canvas, drives the sim over the
 * harness seam, and renders interpolated robot motion under a fixed isometric
 * camera. Reports GPU status without throwing when WebGPU is missing.
 */
export function SimView({ simRun }: { simRun: SimRun }): React.JSX.Element {
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const [status, setStatus] = useState<GpuStatus>("initializing");
    const {
        connection,
        running,
        busy,
        window: tickWindow,
        state,
        applyError,
        start,
        stop,
        restart,
        reset,
        reseed,
        setScenario,
        setSpeed,
    } = simRun;

    // sim controls are usable only when connected and not locked by a running
    // AI pass (a pass restarts the sim, so mid-pass poking would race it).
    const interactive = connection === "connected" && !busy;

    // keep the latest tick window in a ref so the animation loop reads it
    // without re-subscribing the rAF callback on every tick.
    const windowRef = useRef(tickWindow);
    windowRef.current = tickWindow;

    useEffect(() => {
        const canvas = canvasRef.current;
        if (!canvas) {
            return;
        }
        let cancelled = false;
        let renderer: WebGpuSimRenderer | undefined;
        let frame = 0;

        // acquire a device, build the renderer, and run the interpolated draw
        // loop. Every failure path sets a status rather than throwing.
        async function initWebGpu(target: HTMLCanvasElement): Promise<void> {
            if (!navigator.gpu) {
                setStatus("unavailable");
                return;
            }
            try {
                const adapter = await navigator.gpu.requestAdapter();
                if (!adapter) {
                    setStatus("unavailable");
                    return;
                }
                const device = await adapter.requestDevice();
                const context = target.getContext("webgpu");
                if (!context) {
                    setStatus("unavailable");
                    return;
                }
                const format = navigator.gpu.getPreferredCanvasFormat();
                context.configure({ device, format, alphaMode: "opaque" });
                if (cancelled) {
                    return;
                }
                renderer = new WebGpuSimRenderer(device, context, format);
                setStatus("ready");

                const loop = (): void => {
                    if (cancelled || renderer === undefined) {
                        return;
                    }
                    resizeCanvas(target);
                    const win = windowRef.current;
                    if (win !== undefined) {
                        // interpolate against the interval the CURRENT run is
                        // ticking at (carried on the snapshot) so motion stays in
                        // sync with the presenter speed, not a hardcoded cadence.
                        const tickMs =
                            win.current.tickIntervalMs ||
                            DEFAULT_TICK_DURATION_MS;
                        const t = (performance.now() - win.at) / tickMs;
                        const state = win.current;
                        const positions = interpolateRobots(
                            win.prev.robots,
                            state.robots,
                            t,
                        );
                        // merge interpolated positions with each robot's discrete
                        // activity/battery/carrying (matched by id) into the view
                        // the renderer draws: body, carried marker, battery bar.
                        const byId = new Map(positions.map((r) => [r.id, r]));
                        const robots: RobotView[] = state.robots.map(
                            (robot) => {
                                const pos = byId.get(robot.id);
                                return {
                                    id: robot.id,
                                    x: pos?.x ?? robot.x,
                                    y: pos?.y ?? robot.y,
                                    activity: robot.activity,
                                    battery: robot.battery,
                                    carrying: robot.carrying,
                                };
                            },
                        );
                        renderer.draw(robots, state.grid, {
                            inputSlot: state.inputSlot,
                            dropoff: state.dropoff,
                            storage: state.storage,
                            chargers: state.chargers,
                            inbound: state.inbound,
                            orders: state.orders,
                        });
                    }
                    frame = requestAnimationFrame(loop);
                };
                frame = requestAnimationFrame(loop);
            } catch {
                if (!cancelled) {
                    setStatus("error");
                }
            }
        }

        void initWebGpu(canvas);
        return () => {
            cancelled = true;
            cancelAnimationFrame(frame);
            renderer?.dispose();
        };
    }, []);

    return (
        <div className="sim-view" data-testid="sim-view">
            <canvas
                ref={canvasRef}
                className="sim-canvas"
                data-testid="sim-canvas"
            />
            <div
                className="sim-controls"
                data-testid="sim-controls"
                data-locked={busy ? "" : undefined}
            >
                <button
                    type="button"
                    className="sim-run-button"
                    data-testid="sim-run-button"
                    disabled={!interactive}
                    onClick={running ? stop : start}
                >
                    {running ? "Pause" : "Run"}
                </button>
                <button
                    type="button"
                    className="sim-run-button"
                    data-testid="sim-restart-button"
                    disabled={!interactive}
                    onClick={restart}
                >
                    Restart
                </button>
                <button
                    type="button"
                    className="sim-run-button"
                    data-testid="sim-reset-button"
                    disabled={!interactive}
                    onClick={reset}
                >
                    Reset
                </button>
                <label className="sim-speed" data-testid="sim-speed">
                    <span className="sim-speed-label">Speed</span>
                    <select
                        className="sim-speed-select"
                        data-testid="sim-speed-select"
                        disabled={!interactive}
                        value={selectedSpeedLabel(state?.tickIntervalMs)}
                        onChange={(e) => {
                            const preset = SPEED_PRESETS.find(
                                (p) => p.label === e.target.value,
                            );
                            if (preset !== undefined) {
                                setSpeed({
                                    tickIntervalMs:
                                        DEFAULT_TICK_DURATION_MS *
                                        preset.factor,
                                });
                            }
                        }}
                    >
                        {SPEED_PRESETS.map((preset) => (
                            <option key={preset.label} value={preset.label}>
                                {preset.label}
                            </option>
                        ))}
                    </select>
                </label>
            </div>
            {applyError !== null && applyError.length > 0 ? (
                <p
                    className="sim-apply-error"
                    data-testid="sim-apply-error"
                    role="alert"
                >
                    {formatApplyError(applyError)}
                </p>
            ) : null}
            {state !== undefined ? (
                <PresenterControls
                    seed={state.seed}
                    scenario={state.scenario}
                    enabled={connection === "connected"}
                    locked={busy}
                    onReseed={reseed}
                    onSetScenario={setScenario}
                />
            ) : null}
            <div className="sim-status" data-testid="sim-status">
                {STATUS_LABEL[status]}
            </div>
        </div>
    );
}

/**
 * Map an effective tick interval back to the matching speed-preset label so the
 * selector reflects the run's current speed. Falls back to 1x when the interval
 * is unknown or matches no preset (e.g. a custom value set out-of-band).
 */
function selectedSpeedLabel(tickIntervalMs: number | undefined): string {
    if (tickIntervalMs === undefined) {
        return "1x";
    }
    for (const preset of SPEED_PRESETS) {
        if (DEFAULT_TICK_DURATION_MS * preset.factor === tickIntervalMs) {
            return preset.label;
        }
    }
    return "1x";
}

/**
 * Summarize the diagnostics from a restart whose editor draft failed to compile
 * into a single presenter-facing line: the first error with its 1-based line,
 * plus a count of any remainder. The run still restarts on the last-good policy
 * (ADR-0015); this only tells the presenter the edited draft did not take effect.
 */
function formatApplyError(
    diagnostics: readonly { message: string; line: number }[],
): string {
    const [first, ...rest] = diagnostics;
    const where = `line ${first.line + 1}`;
    const more = rest.length > 0 ? ` (+${rest.length} more)` : "";
    return `Policy not applied — kept the last working version. ${where}: ${first.message}${more}`;
}

/** Match the canvas backing-store size to its displayed size (DPR-aware). */
function resizeCanvas(canvas: HTMLCanvasElement): void {
    const dpr = window.devicePixelRatio || 1;
    const width = Math.max(1, Math.floor(canvas.clientWidth * dpr));
    const height = Math.max(1, Math.floor(canvas.clientHeight * dpr));
    if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
    }
}
