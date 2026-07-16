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

/** The wall-clock duration of one sim tick, matching the server tick interval. */
const TICK_DURATION_MS = 250;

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
        window: tickWindow,
        state,
        start,
        stop,
        restart,
        reseed,
        setScenario,
    } = simRun;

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
                        const t =
                            (performance.now() - win.at) / TICK_DURATION_MS;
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
            <div className="sim-controls" data-testid="sim-controls">
                <button
                    type="button"
                    className="sim-run-button"
                    data-testid="sim-run-button"
                    disabled={connection !== "connected"}
                    onClick={running ? stop : start}
                >
                    {running ? "Pause" : "Run"}
                </button>
                <button
                    type="button"
                    className="sim-run-button"
                    data-testid="sim-restart-button"
                    disabled={connection !== "connected"}
                    onClick={restart}
                >
                    Restart
                </button>
            </div>
            {state !== undefined ? (
                <PresenterControls
                    seed={state.seed}
                    scenario={state.scenario}
                    enabled={connection === "connected"}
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
