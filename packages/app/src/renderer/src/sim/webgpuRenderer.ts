// the WebGPU isometric renderer for the sim. It draws the grid footprint,
// topology, robots and orders as real shaded cuboids under a fixed orthographic
// isometric camera (ADR-0007). Positions come already-interpolated from the
// render loop, so this module is a thin, stateless-per-frame drawer over an
// instanced cube pipeline with a depth buffer. It touches WebGPU only; the
// camera + geometry math live in simRender.ts.

import {
    buildFootprintBox,
    buildOrderBoxes,
    buildPathableBoxes,
    buildRobotBoxes,
    buildTopologyBoxes,
    computeIsoCamera,
    type RobotView,
    type SceneBox,
    type Topology,
} from "./simRender";
import type { GridDims } from "wpl-harness-server/protocol";

// a unit cube centered at the origin, spanning [-0.5, 0.5]^3. Each of the 6
// faces is two triangles (36 vertices); every vertex carries its position and
// the face normal so the shader can shade faces by orientation. Layout per
// vertex: px, py, pz, nx, ny, nz. One face per row-group, kept unformatted so
// the position/normal grouping stays readable.
// biome-ignore format: hand-aligned vertex table, one face per group
const CUBE_VERTICES = new Float32Array([
    // +z (top)
    -0.5,-0.5, 0.5,  0,0,1,   0.5,-0.5, 0.5,  0,0,1,   0.5, 0.5, 0.5,  0,0,1,
    -0.5,-0.5, 0.5,  0,0,1,   0.5, 0.5, 0.5,  0,0,1,  -0.5, 0.5, 0.5,  0,0,1,
    // -z (bottom)
    -0.5,-0.5,-0.5,  0,0,-1,  0.5, 0.5,-0.5,  0,0,-1,  0.5,-0.5,-0.5,  0,0,-1,
    -0.5,-0.5,-0.5,  0,0,-1, -0.5, 0.5,-0.5,  0,0,-1,  0.5, 0.5,-0.5,  0,0,-1,
    // +x
     0.5,-0.5,-0.5,  1,0,0,   0.5, 0.5, 0.5,  1,0,0,   0.5,-0.5, 0.5,  1,0,0,
     0.5,-0.5,-0.5,  1,0,0,   0.5, 0.5,-0.5,  1,0,0,   0.5, 0.5, 0.5,  1,0,0,
    // -x
    -0.5,-0.5,-0.5, -1,0,0,  -0.5,-0.5, 0.5, -1,0,0,  -0.5, 0.5, 0.5, -1,0,0,
    -0.5,-0.5,-0.5, -1,0,0,  -0.5, 0.5, 0.5, -1,0,0,  -0.5, 0.5,-0.5, -1,0,0,
    // +y
    -0.5, 0.5,-0.5,  0,1,0,  -0.5, 0.5, 0.5,  0,1,0,   0.5, 0.5, 0.5,  0,1,0,
    -0.5, 0.5,-0.5,  0,1,0,   0.5, 0.5, 0.5,  0,1,0,   0.5, 0.5,-0.5,  0,1,0,
    // -y
    -0.5,-0.5,-0.5,  0,-1,0,  0.5,-0.5, 0.5,  0,-1,0, -0.5,-0.5, 0.5,  0,-1,0,
    -0.5,-0.5,-0.5,  0,-1,0,  0.5,-0.5,-0.5,  0,-1,0,  0.5,-0.5, 0.5,  0,-1,0,
]);

/** Vertices in the cube mesh (6 faces * 2 triangles * 3 verts). */
const CUBE_VERTEX_COUNT = 36;
/** Floats per cube vertex: position(3) + normal(3). */
const FLOATS_PER_VERTEX = 6;

// WGSL: instanced cubes. The uniform carries the world->clip view-projection
// matrix and the light direction; each instance supplies a world-space center,
// a half-extent, and an rgba color. The vertex shader places + scales the unit
// cube and the fragment shader shades each face by an ambient term (the general
// overhead warehouse lighting) plus a directional term from the light.
const SHADER = /* wgsl */ `
struct Uniforms {
    viewProj : mat4x4<f32>,
    light    : vec4<f32>,   // xyz = normalized light dir, w unused
};
@group(0) @binding(0) var<uniform> u : Uniforms;

struct VsIn {
    @location(0) pos      : vec3<f32>,
    @location(1) normal   : vec3<f32>,
    @location(2) center   : vec3<f32>,
    @location(3) halfSize : vec3<f32>,
    @location(4) color    : vec4<f32>,
};

struct VsOut {
    @builtin(position) clip : vec4<f32>,
    @location(0) color      : vec4<f32>,
    @location(1) normal     : vec3<f32>,
};

@vertex
fn vs(in : VsIn) -> VsOut {
    let world = in.center + in.pos * (in.halfSize * 2.0);
    var out : VsOut;
    out.clip = u.viewProj * vec4<f32>(world, 1.0);
    out.color = in.color;
    out.normal = in.normal;
    return out;
}

// ambient floor so no face reads pure black (general overhead warehouse light),
// plus a directional term that brightens faces turned toward the key light. The
// three-tone result (bright top, mid + dark sides) sells the cuboid form.
const AMBIENT : f32 = 0.55;
const DIRECT  : f32 = 0.45;

@fragment
fn fs(in : VsOut) -> @location(0) vec4<f32> {
    let n = normalize(in.normal);
    let diffuse = max(dot(n, u.light.xyz), 0.0);
    let shade = AMBIENT + DIRECT * diffuse;
    return vec4<f32>(in.color.rgb * shade, in.color.a);
}
`;

/** Floats per instance: center(3) + halfSize(3) + color(4) = 10. */
const FLOATS_PER_INSTANCE = 10;
/** Depth texture format for the occlusion pass. */
const DEPTH_FORMAT: GPUTextureFormat = "depth24plus";

/**
 * A WebGPU renderer for the isometric sim scene, drawing shaded 3D cuboids under
 * a fixed orthographic isometric camera with a depth buffer. Construct with an
 * acquired device + configured context, then call {@link draw} each animation
 * frame with the interpolated robot frames and the grid dimensions.
 */
export class WebGpuSimRenderer {
    private readonly device: GPUDevice;
    private readonly context: GPUCanvasContext;
    private readonly format: GPUTextureFormat;
    private readonly pipeline: GPURenderPipeline;
    private readonly cubeBuffer: GPUBuffer;
    private readonly uniformBuffer: GPUBuffer;
    private readonly bindGroup: GPUBindGroup;
    private instanceBuffer: GPUBuffer | undefined;
    private instanceCapacity = 0;
    private depthTexture: GPUTexture | undefined;
    private depthWidth = 0;
    private depthHeight = 0;

    constructor(
        device: GPUDevice,
        context: GPUCanvasContext,
        format: GPUTextureFormat,
    ) {
        this.device = device;
        this.context = context;
        this.format = format;

        this.cubeBuffer = device.createBuffer({
            size: CUBE_VERTICES.byteLength,
            usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
        });
        device.queue.writeBuffer(this.cubeBuffer, 0, CUBE_VERTICES);

        this.uniformBuffer = device.createBuffer({
            // mat4x4 (16 floats) + light vec4 (4 floats) = 20 floats.
            size: 20 * 4,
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
                        arrayStride: FLOATS_PER_VERTEX * 4,
                        attributes: [
                            {
                                shaderLocation: 0,
                                offset: 0,
                                format: "float32x3",
                            },
                            {
                                shaderLocation: 1,
                                offset: 12,
                                format: "float32x3",
                            },
                        ],
                    },
                    {
                        arrayStride: FLOATS_PER_INSTANCE * 4,
                        stepMode: "instance",
                        attributes: [
                            {
                                shaderLocation: 2,
                                offset: 0,
                                format: "float32x3",
                            },
                            {
                                shaderLocation: 3,
                                offset: 12,
                                format: "float32x3",
                            },
                            {
                                shaderLocation: 4,
                                offset: 24,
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
            primitive: {
                // no back-face culling: the custom orthographic-iso matrix can
                // flip triangle winding, and the depth buffer already resolves
                // occlusion correctly, so culling would only risk dropping
                // visible faces for no real gain at this instance count.
                topology: "triangle-list",
            },
            depthStencil: {
                format: DEPTH_FORMAT,
                depthWriteEnabled: true,
                depthCompare: "less",
            },
        });

        this.bindGroup = device.createBindGroup({
            layout: this.pipeline.getBindGroupLayout(0),
            entries: [{ binding: 0, resource: { buffer: this.uniformBuffer } }],
        });
    }

    /**
     * Render one frame: the grid footprint as a flat slab, the fixed I/O
     * topology (input slot, dropoff band, chargers, inbound, storage blocks),
     * each robot as a cuboid, and the pending-order stack on top. All boxes are
     * positioned in grid/world space; the orthographic isometric camera keeps
     * the whole warehouse in view with correct depth occlusion.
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

        const camera = computeIsoCamera(grid, width, height);
        const instances = this.buildInstances(robots, grid, topology);
        this.uploadInstances(instances.data);

        // uniform: view-projection matrix (16) followed by light dir (vec4).
        const uniforms = new Float32Array(20);
        uniforms.set(camera.viewProj, 0);
        uniforms[16] = camera.light[0];
        uniforms[17] = camera.light[1];
        uniforms[18] = camera.light[2];
        uniforms[19] = 0;
        this.device.queue.writeBuffer(this.uniformBuffer, 0, uniforms);

        const depthView = this.ensureDepth(width, height);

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
            depthStencilAttachment: {
                view: depthView,
                depthClearValue: 1,
                depthLoadOp: "clear",
                depthStoreOp: "store",
            },
        });
        pass.setPipeline(this.pipeline);
        pass.setBindGroup(0, this.bindGroup);
        pass.setVertexBuffer(0, this.cubeBuffer);
        if (this.instanceBuffer !== undefined && instances.count > 0) {
            pass.setVertexBuffer(1, this.instanceBuffer);
            pass.draw(CUBE_VERTEX_COUNT, instances.count);
        }
        pass.end();
        this.device.queue.submit([encoder.finish()]);
    }

    /**
     * Build the per-instance cube data: the grid footprint slab, the pathable
     * floor cells, the fixed topology (floor markings + storage blocks + inbound
     * stack), the robots, and finally the pending-order stack. With a depth
     * buffer the emit order no longer decides occlusion, so this is simply the
     * union of every builder's boxes.
     */
    private buildInstances(
        robots: readonly RobotView[],
        grid: GridDims,
        topology: Topology,
    ): { data: Float32Array<ArrayBuffer>; count: number } {
        const boxes: SceneBox[] = [
            buildFootprintBox(grid),
            ...buildPathableBoxes(grid, topology.storage),
            ...buildTopologyBoxes(topology),
            ...buildRobotBoxes(robots),
            ...buildOrderBoxes(topology),
        ];
        const count = boxes.length;
        const data = new Float32Array(count * FLOATS_PER_INSTANCE);
        for (let i = 0; i < count; i++) {
            this.writeInstance(data, i, boxes[i]!);
        }
        return { data, count };
    }

    /** Write one box's world center / half-extent / color into the packed array. */
    private writeInstance(
        data: Float32Array,
        index: number,
        box: SceneBox,
    ): void {
        const base = index * FLOATS_PER_INSTANCE;
        // center: (cx, cy) on the ground plane, z at the box's vertical middle.
        data[base] = box.cx;
        data[base + 1] = box.cy;
        data[base + 2] = box.base + box.height / 2;
        // half-extents on x/y (ground) and z (height).
        data[base + 3] = box.hx;
        data[base + 4] = box.hy;
        data[base + 5] = box.height / 2;
        data[base + 6] = box.color[0];
        data[base + 7] = box.color[1];
        data[base + 8] = box.color[2];
        data[base + 9] = box.color[3];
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
        if (this.instanceBuffer !== undefined && data.byteLength > 0) {
            this.device.queue.writeBuffer(this.instanceBuffer, 0, data);
        }
    }

    /** (Re)create the depth texture to match the canvas size and return its view. */
    private ensureDepth(width: number, height: number): GPUTextureView {
        if (
            this.depthTexture === undefined ||
            this.depthWidth !== width ||
            this.depthHeight !== height
        ) {
            this.depthTexture?.destroy();
            this.depthTexture = this.device.createTexture({
                size: { width, height },
                format: DEPTH_FORMAT,
                usage: GPUTextureUsage.RENDER_ATTACHMENT,
            });
            this.depthWidth = width;
            this.depthHeight = height;
        }
        return this.depthTexture.createView();
    }

    /** Release GPU resources held by the renderer. */
    dispose(): void {
        this.cubeBuffer.destroy();
        this.uniformBuffer.destroy();
        this.instanceBuffer?.destroy();
        this.depthTexture?.destroy();
    }

    /** @returns the canvas texture format the renderer was configured with. */
    get textureFormat(): GPUTextureFormat {
        return this.format;
    }
}
