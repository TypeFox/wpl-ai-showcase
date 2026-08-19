// the WebGPU isometric renderer for the walking-skeleton sim. It draws the grid
// footprint and the robots as isometric diamonds/boxes under a fixed overhead
// camera (ADR-0007). Positions come already-interpolated from the render loop,
// so this module is a thin, stateless-per-frame drawer over a small instanced
// pipeline. It touches WebGPU only; the projection math lives in simRender.ts.

import {
    buildOrderTiles,
    buildPathableTiles,
    buildRobotTiles,
    buildTopologyTiles,
    projectIso,
    type RobotView,
    type Topology,
} from "./simRender";
import type { GridDims } from "wpl-harness-server/protocol";

// a single unit quad (two triangles) in clip-independent local space; the
// vertex shader places and scales it per instance and applies the isometric +
// viewport transform via the uniform block.
const QUAD_VERTICES = new Float32Array([0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1]);

// WGSL: instanced quads. Each instance supplies a screen-space center, a
// half-size, and an rgba color; the uniform carries the pixel->clip transform.
const SHADER = /* wgsl */ `
struct Uniforms {
    viewport : vec2<f32>,
    offset   : vec2<f32>,
};
@group(0) @binding(0) var<uniform> u : Uniforms;

struct VsIn {
    @location(0) corner   : vec2<f32>,
    @location(1) center   : vec2<f32>,
    @location(2) halfSize : vec2<f32>,
    @location(3) color    : vec4<f32>,
};

struct VsOut {
    @builtin(position) pos : vec4<f32>,
    @location(0) color     : vec4<f32>,
};

@vertex
fn vs(in : VsIn) -> VsOut {
    // corner in [0,1]^2 -> [-1,1]^2 around the instance center.
    let local = (in.corner - vec2<f32>(0.5, 0.5)) * 2.0 * in.halfSize;
    let screen = in.center + local + u.offset;
    // pixel space -> clip space; flip Y so +y points down on screen.
    let clip = vec2<f32>(
        screen.x / u.viewport.x * 2.0 - 1.0,
        1.0 - screen.y / u.viewport.y * 2.0,
    );
    var out : VsOut;
    out.pos = vec4<f32>(clip, 0.0, 1.0);
    out.color = in.color;
    return out;
}

@fragment
fn fs(in : VsOut) -> @location(0) vec4<f32> {
    return in.color;
}
`;

/** Bytes per instance: center(2) + halfSize(2) + color(4) = 8 floats. */
const FLOATS_PER_INSTANCE = 8;

/**
 * A WebGPU renderer for the isometric sim scene. Construct with an acquired
 * device + configured context, then call {@link draw} each animation frame with
 * the interpolated robot frames and the grid dimensions.
 */
export class WebGpuSimRenderer {
    private readonly device: GPUDevice;
    private readonly context: GPUCanvasContext;
    private readonly format: GPUTextureFormat;
    private readonly pipeline: GPURenderPipeline;
    private readonly quadBuffer: GPUBuffer;
    private readonly uniformBuffer: GPUBuffer;
    private readonly bindGroup: GPUBindGroup;
    private instanceBuffer: GPUBuffer | undefined;
    private instanceCapacity = 0;

    constructor(
        device: GPUDevice,
        context: GPUCanvasContext,
        format: GPUTextureFormat,
    ) {
        this.device = device;
        this.context = context;
        this.format = format;

        this.quadBuffer = device.createBuffer({
            size: QUAD_VERTICES.byteLength,
            usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
        });
        device.queue.writeBuffer(this.quadBuffer, 0, QUAD_VERTICES);

        this.uniformBuffer = device.createBuffer({
            size: 4 * 4, // vec2 viewport + vec2 offset
            usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
        });

        const module = device.createShaderModule({ code: SHADER });
        this.pipeline = device.createRenderPipeline({
            layout: "auto",
            vertex: {
                module,
                entryPoint: "vs",
                buffers: [
                    {
                        arrayStride: 2 * 4,
                        attributes: [
                            {
                                shaderLocation: 0,
                                offset: 0,
                                format: "float32x2",
                            },
                        ],
                    },
                    {
                        arrayStride: FLOATS_PER_INSTANCE * 4,
                        stepMode: "instance",
                        attributes: [
                            {
                                shaderLocation: 1,
                                offset: 0,
                                format: "float32x2",
                            },
                            {
                                shaderLocation: 2,
                                offset: 8,
                                format: "float32x2",
                            },
                            {
                                shaderLocation: 3,
                                offset: 16,
                                format: "float32x4",
                            },
                        ],
                    },
                ],
            },
            fragment: {
                module,
                entryPoint: "fs",
                targets: [{ format }],
            },
            primitive: { topology: "triangle-list" },
        });

        this.bindGroup = device.createBindGroup({
            layout: this.pipeline.getBindGroupLayout(0),
            entries: [{ binding: 0, resource: { buffer: this.uniformBuffer } }],
        });
    }

    /**
     * Render one frame: the grid footprint as a large flat diamond, the fixed
     * I/O topology (input slot, dropoff band, storage blocks), plus each robot
     * as a smaller diamond tile. The scene is centered in the canvas by a
     * uniform offset so the fixed camera keeps the whole warehouse in view.
     *
     * @param robots interpolated robot views (position, activity, battery)
     * @param grid the grid dimensions
     * @param topology the fixed I/O + chargers + inbound layout to visualize
     */
    draw(
        robots: readonly RobotView[],
        grid: GridDims,
        topology: Topology,
    ): void {
        const canvas = this.context.canvas as HTMLCanvasElement;
        const width = canvas.width;
        const height = canvas.height;

        // fit the isometric diamond of the whole grid into the canvas.
        const isoWidth = grid.width + grid.height || 1;
        const tile = Math.max(2, Math.floor((width * 0.9) / isoWidth));
        // center: grid center cell projected to screen, then shifted to canvas mid.
        const center = projectIso(grid.width / 2, grid.height / 2, tile);

        const instances = this.buildInstances(robots, grid, tile, topology);
        this.uploadInstances(instances.data);

        this.device.queue.writeBuffer(
            this.uniformBuffer,
            0,
            new Float32Array([
                width,
                height,
                width / 2 - center.sx,
                height / 2 - center.sy,
            ]),
        );

        const encoder = this.device.createCommandEncoder();
        const pass = encoder.beginRenderPass({
            colorAttachments: [
                {
                    view: this.context.getCurrentTexture().createView(),
                    clearValue: { r: 0.07, g: 0.08, b: 0.11, a: 1 },
                    loadOp: "clear",
                    storeOp: "store",
                },
            ],
        });
        pass.setPipeline(this.pipeline);
        pass.setBindGroup(0, this.bindGroup);
        pass.setVertexBuffer(0, this.quadBuffer);
        if (this.instanceBuffer !== undefined && instances.count > 0) {
            pass.setVertexBuffer(1, this.instanceBuffer);
            pass.draw(6, instances.count);
        }
        pass.end();
        this.device.queue.submit([encoder.finish()]);
    }

    /**
     * Build the per-instance data in painter order: grid footprint, the subtle
     * pathable-cell diamonds (so the walkable route set is legible), then the
     * fixed I/O topology (floor markings + storage blocks), then one tile per
     * robot on top.
     */
    private buildInstances(
        robots: readonly RobotView[],
        grid: GridDims,
        tile: number,
        topology: Topology,
    ): { data: Float32Array<ArrayBuffer>; count: number } {
        const pathableTiles = buildPathableTiles(grid, topology.storage, tile);
        const topologyTiles = buildTopologyTiles(topology, tile);
        const robotTiles = buildRobotTiles(robots, tile);
        // the pending-order stack draws LAST so it stays legible over robots
        // standing in the dropoff zone (unlike the inbound stack in topology).
        const orderTiles = buildOrderTiles(topology, tile);
        const count =
            1 +
            pathableTiles.length +
            topologyTiles.length +
            robotTiles.length +
            orderTiles.length;
        const data = new Float32Array(count * FLOATS_PER_INSTANCE);

        // instance 0: the grid footprint, a dim diamond spanning the whole grid.
        const gc = projectIso(grid.width / 2, grid.height / 2, tile);
        const half = ((grid.width + grid.height) * tile) / 2;
        this.writeInstance(
            data,
            0,
            gc.sx,
            gc.sy,
            half,
            half / 2,
            [0.16, 0.18, 0.24, 1],
        );

        // painter order: pathable floor cells, then topology floor/blocks, then
        // robots, and finally the order stack on top of everything.
        let next = 1;
        for (const t of [
            ...pathableTiles,
            ...topologyTiles,
            ...robotTiles,
            ...orderTiles,
        ]) {
            this.writeInstance(data, next, t.cx, t.cy, t.hx, t.hy, t.color);
            next += 1;
        }
        return { data, count };
    }

    /** Write one instance's center/halfSize/color into the packed array. */
    private writeInstance(
        data: Float32Array,
        index: number,
        cx: number,
        cy: number,
        hx: number,
        hy: number,
        color: readonly [number, number, number, number],
    ): void {
        const base = index * FLOATS_PER_INSTANCE;
        data[base] = cx;
        data[base + 1] = cy;
        data[base + 2] = hx;
        data[base + 3] = hy;
        data[base + 4] = color[0];
        data[base + 5] = color[1];
        data[base + 6] = color[2];
        data[base + 7] = color[3];
    }

    /** (Re)allocate the instance buffer as needed and upload the frame data. */
    private uploadInstances(data: Float32Array<ArrayBuffer>): void {
        if (data.byteLength > this.instanceCapacity) {
            this.instanceBuffer?.destroy();
            this.instanceBuffer = this.device.createBuffer({
                size: data.byteLength,
                usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
            });
            this.instanceCapacity = data.byteLength;
        }
        if (this.instanceBuffer !== undefined) {
            this.device.queue.writeBuffer(this.instanceBuffer, 0, data);
        }
    }

    /** Release GPU resources held by the renderer. */
    dispose(): void {
        this.quadBuffer.destroy();
        this.uniformBuffer.destroy();
        this.instanceBuffer?.destroy();
    }

    /** @returns the canvas texture format the renderer was configured with. */
    get textureFormat(): GPUTextureFormat {
        return this.format;
    }
}
