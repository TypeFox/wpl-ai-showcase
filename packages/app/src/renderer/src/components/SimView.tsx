import { useEffect, useRef, useState } from "react";

// mounts a WebGPU-capable canvas for the 3D warehouse renderer. The renderer
// itself (isometric camera, robots, grid) lands in a later slice; this slice
// only proves the canvas mounts and a WebGPU device can be acquired without
// error, degrading gracefully where WebGPU is unavailable.

type GpuStatus = "initializing" | "ready" | "unavailable" | "error";

const STATUS_LABEL: Record<GpuStatus, string> = {
    initializing: "Initializing WebGPU…",
    ready: "WebGPU ready",
    unavailable: "WebGPU unavailable in this environment",
    error: "WebGPU initialization failed",
};

/**
 * The 3D simulation view. Mounts a canvas and attempts to acquire a WebGPU
 * device, reporting status without throwing when WebGPU is missing.
 */
export function SimView(): React.JSX.Element {
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const [status, setStatus] = useState<GpuStatus>("initializing");

    useEffect(() => {
        const canvas = canvasRef.current;
        if (!canvas) {
            return;
        }
        let cancelled = false;

        // acquire a device and configure the canvas context. Every failure path
        // sets a status rather than throwing so the shell stays alive.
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
                context.configure({
                    device,
                    format: navigator.gpu.getPreferredCanvasFormat(),
                    alphaMode: "opaque",
                });
                if (!cancelled) {
                    setStatus("ready");
                }
            } catch {
                if (!cancelled) {
                    setStatus("error");
                }
            }
        }

        void initWebGpu(canvas);
        return () => {
            cancelled = true;
        };
    }, []);

    return (
        <div className="sim-view" data-testid="sim-view">
            <canvas
                ref={canvasRef}
                className="sim-canvas"
                data-testid="sim-canvas"
            />
            <div className="sim-status" data-testid="sim-status">
                {STATUS_LABEL[status]}
            </div>
        </div>
    );
}
