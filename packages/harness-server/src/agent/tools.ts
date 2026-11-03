/**
 * The AI tool surface (ADR-0012, ADR-0017) — server-internal, never on the WS
 * wire. Seven small, sim-specific tools wired to the real sim / DSL / language
 * services: the model calls them, the harness executes them in-process against
 * a live {@link HarnessSession} and {@link PolicyCompiler}, and returns
 * JSON-serializable results back into the agent loop.
 *
 * The policy source the AI reads and edits (readPolicy/writePolicy) is a cached
 * working draft supplied by the client at setup and held here until a new one
 * arrives (see {@link AgentContext}). applyAndRestart compiles + installs that
 * draft and restarts the sim on the SAME pinned seed (ADR-0011) — the AI never
 * touches the seed. The plan step offers it from the first turn (ADR-0013).
 */

import type { Tool } from "@anthropic-ai/sdk/resources/messages";
import type { PolicyCompiler, PolicyDiagnostic } from "../apply.js";
import { DOC_TOPICS, lookupDocumentation } from "./docs.js";
import type { HarnessSession } from "../session.js";
import type { MetricGroupKey } from "../telemetry.js";

/**
 * The mutable working-draft policy the AI operates on. Held in a small object so
 * writePolicy can mutate it and later tools (getDiagnostics, applyAndRestart)
 * see the update. Seeded by the client at setup; there is no baked default in
 * production (the shipped default is a test-only convenience).
 */
export interface PolicyDraft {
    /** The current WPL policy source the AI is reading and editing. */
    source: string;
    /**
     * The source most recently installed by applyAndRestart, or undefined if the
     * AI has not applied anything. The workflow compares it to {@link source} to
     * skip its own apply/restart when the AI already applied the final draft.
     */
    appliedSource?: string;
}

/**
 * Everything the tools need to reach the real systems in-process. Assembled by
 * the agent loop and passed to {@link executeTool}. Server-internal (ADR-0017).
 */
export interface AgentContext {
    /** The live sim + run-control session (telemetry, applyPolicy, restart). */
    readonly session: HarnessSession;
    /** Compiles the working draft for getDiagnostics (real Langium diagnostics). */
    readonly compiler: PolicyCompiler;
    /** The cached working-draft policy source (mutated by writePolicy). */
    readonly draft: PolicyDraft;
}

/**
 * The seven tool definitions exposed to the model (ADR-0012). Descriptions are
 * prescriptive about WHEN to call each tool — the digest tools are explicitly
 * framed as factual-only so the diagnostic leap stays the AI's (ADR-0014).
 */
export const AGENT_TOOLS: readonly Tool[] = [
    {
        name: "getTelemetrySummary",
        description:
            "Get a strictly factual digest of the running simulation's telemetry — four metric groups (orders/service, battery health, throughput/flow, motion/congestion). Reports symptoms only (e.g. counts, rates, averages); it never diagnoses a cause. Call this first when asked to improve metrics, to observe the current system state before reasoning about the policy.",
        input_schema: { type: "object", properties: {}, required: [] },
    },
    {
        name: "queryTelemetry",
        description:
            "Query one telemetry metric group for a targeted follow-up, optionally over a tick range. Use after getTelemetrySummary when you need to drill into a specific group or window rather than the whole run.",
        input_schema: {
            type: "object",
            properties: {
                group: {
                    type: "string",
                    enum: [
                        "ordersService",
                        "batteryHealth",
                        "throughputFlow",
                        "motionCongestion",
                    ],
                    description: "The metric group to query.",
                },
                fromTick: {
                    type: "integer",
                    description: "Optional inclusive start tick of the window.",
                },
                toTick: {
                    type: "integer",
                    description: "Optional inclusive end tick of the window.",
                },
            },
            required: ["group"],
        },
    },
    {
        name: "readPolicy",
        description:
            "Read the current WPL policy source you are working on. Call this before editing so your changes are based on the actual current policy.",
        input_schema: { type: "object", properties: {}, required: [] },
    },
    {
        name: "writePolicy",
        description:
            "Replace the working-draft WPL policy source with a new version. This updates the draft only — it does not compile or apply it. Follow with getDiagnostics to check it, then applyAndRestart to run it.",
        input_schema: {
            type: "object",
            properties: {
                source: {
                    type: "string",
                    description: "The full new WPL policy source.",
                },
            },
            required: ["source"],
        },
    },
    {
        name: "getDiagnostics",
        description:
            "Compile the current working-draft policy through the real language services and return any diagnostics (parser and type errors) with line/character positions. Call this after writePolicy and before applyAndRestart; if it returns errors, fix the policy and check again.",
        input_schema: { type: "object", properties: {}, required: [] },
    },
    {
        name: "applyAndRestart",
        description:
            "Compile and apply the current working-draft policy, then restart the simulation from tick 0 on the same fixed seed so the before/after comparison is controlled. If the policy fails to compile the apply is rejected (the previous policy keeps running) and the diagnostics are returned. Call this once the draft compiles cleanly and you are satisfied with it; the app then observes the restarted run and reports the before/after results.",
        input_schema: { type: "object", properties: {}, required: [] },
    },
    {
        name: "getDocumentation",
        description:
            "Retrieve curated documentation about the policy language and domain on demand. Call with no topic to list the available topics; call with a topic to read it. Available topics: language (WPL structure — rules, guards, yield/done, match/Maybe), api (the full catalog of callable functions and types), domain (warehouse entities and flows), metrics (the four telemetry groups). Pull a topic when you are uncertain, rather than guessing.",
        input_schema: {
            type: "object",
            properties: {
                topic: {
                    type: "string",
                    description: `The documentation topic to retrieve, one of: ${DOC_TOPICS.join(", ")}. Omit to list topics.`,
                },
            },
            required: [],
        },
    },
];

/** Discriminated result of a tool execution, JSON-serialized back to the model. */
export type ToolResult =
    | { readonly ok: true; readonly data: unknown }
    | { readonly ok: false; readonly error: string };

/**
 * Execute a single tool call against the real systems in-process and return a
 * JSON-serializable result. The agent loop wraps this into a `tool_result`
 * content block. Unknown tools and bad arguments return `{ok:false}` rather than
 * throwing, so the loop can surface the error to the model as a tool result.
 *
 * @param ctx the live session / compiler / draft the tools act on
 * @param name the tool name the model requested
 * @param input the tool arguments the model supplied
 * @returns the tool result to feed back into the conversation
 */
export async function executeTool(
    ctx: AgentContext,
    name: string,
    input: Record<string, unknown>,
): Promise<ToolResult> {
    switch (name) {
        case "getTelemetrySummary": {
            // strictly factual (ADR-0014): the raw metric groups, no interpretation.
            return { ok: true, data: ctx.session.getTelemetry().summary() };
        }
        case "queryTelemetry": {
            const group = input.group as MetricGroupKey | undefined;
            if (group === undefined) {
                return {
                    ok: false,
                    error: "queryTelemetry requires a 'group'",
                };
            }
            const range = buildRange(input.fromTick, input.toTick);
            return {
                ok: true,
                data: ctx.session.getTelemetry().query(group, range),
            };
        }
        case "readPolicy": {
            return { ok: true, data: { source: ctx.draft.source } };
        }
        case "writePolicy": {
            const source = input.source;
            if (typeof source !== "string") {
                return {
                    ok: false,
                    error: "writePolicy requires a string 'source'",
                };
            }
            ctx.draft.source = source;
            return { ok: true, data: { written: true } };
        }
        case "getDiagnostics": {
            // real language-services diagnostics for the current draft (ADR-0024).
            const result = await ctx.compiler.apply(ctx.draft.source);
            const diagnostics: readonly PolicyDiagnostic[] = result.ok
                ? []
                : result.diagnostics;
            return { ok: true, data: { diagnostics } };
        }
        case "applyAndRestart": {
            // compile+apply the draft; on success restart on the SAME pinned seed.
            const result = await ctx.session.applyPolicy({
                dsl: ctx.draft.source,
            });
            if (!result.ok) {
                return {
                    ok: true,
                    data: { applied: false, diagnostics: result.diagnostics },
                };
            }
            ctx.draft.appliedSource = ctx.draft.source;
            const state = ctx.session.restartRun();
            return {
                ok: true,
                data: {
                    applied: true,
                    runId: state.runId,
                    seed: state.seed,
                    tick: state.tick,
                },
            };
        }
        case "getDocumentation": {
            // curated corpus with progressive disclosure (8b): no/unknown topic
            // returns the index; a known topic returns its content (docs.ts).
            const topic =
                typeof input.topic === "string" ? input.topic : undefined;
            return { ok: true, data: lookupDocumentation(topic) };
        }
        default:
            return { ok: false, error: `unknown tool: ${name}` };
    }
}

/** Build an optional tick range from loosely-typed tool inputs. */
function buildRange(
    fromTick: unknown,
    toTick: unknown,
): { fromTick?: number; toTick?: number } | undefined {
    const range: { fromTick?: number; toTick?: number } = {};
    if (typeof fromTick === "number") {
        range.fromTick = fromTick;
    }
    if (typeof toTick === "number") {
        range.toTick = toTick;
    }
    return range.fromTick === undefined && range.toTick === undefined
        ? undefined
        : range;
}
