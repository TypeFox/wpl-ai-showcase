// the wire protocol for the harness seam (ADR-0017). This module is the single
// source of truth for the message shapes exchanged over the WebSocket. It has
// ZERO imports — no node, no DOM, no electron — so it can be imported by the
// node server AND, type-only, by the browser client without leaking either
// environment into the other.
//
// The surface is deliberately COARSE and stable: session/control verbs plus a
// subscribe/event stream. It is NOT a remoting of the seven ADR-0012 AI tools;
// those stay server-internal inside the harness loop.

/**
 * The coarse, fixed set of request methods the client may call. `setScenario`
 * and `reseed` are presenter-only control verbs (ADR-0011): the human tunes the
 * scenario and re-rolls the workload; they are NOT part of the AI tool surface.
 */
export type RpcMethod =
    | "startRun"
    | "stopRun"
    | "restartRun"
    | "resetRun"
    | "getState"
    | "subscribe"
    | "setScenario"
    | "setSpeed"
    | "reseed"
    | "applyPolicy"
    | "requestImprovement"
    | "cancelImprovement";

/**
 * The presenter-tunable scenario dials (IMPL-PART-2-RESOLVED.md §2). Every field
 * is optional on the wire so a caller can adjust a subset; the session fills the
 * rest from defaults. Changes take effect on the next restart from idle.
 */
export interface ScenarioConfig {
    /** Number of robots on the grid. */
    readonly robotCount?: number;
    /** Number of chargers (deliberately scarce: fewer than the robots). */
    readonly chargerCount?: number;
    /** Battery units drained per active tick. */
    readonly batteryDrainPerTick?: number;
    /** Battery units restored per charging tick (the recharge-rate dial). */
    readonly chargePerTick?: number;
    /** Finite per-container storage capacity. */
    readonly storageCapacity?: number;
    /** TTL in ticks for new orders. */
    readonly orderTtlTicks?: number;
    /** Number of incoming orders (initial queue and concurrent cap). */
    readonly orderCount?: number;
    /** Number of storage containers laid out. */
    readonly storageContainerCount?: number;
    /** Robot carry capacity. */
    readonly carryCapacity?: number;
    /** Path-cache freshness knob (ADR-0009). */
    readonly recomputePathAfterTicks?: number;
}

/**
 * The scenario dials actually in effect for a run — {@link ScenarioConfig} with
 * every field resolved (defaults and floors applied). Carried on every state
 * snapshot so the presenter UI shows the configuration a run is really using.
 */
export interface EffectiveScenario {
    readonly robotCount: number;
    readonly chargerCount: number;
    readonly batteryDrainPerTick: number;
    readonly chargePerTick: number;
    readonly storageCapacity: number;
    readonly orderTtlTicks: number;
    readonly orderCount: number;
    readonly storageContainerCount: number;
    readonly carryCapacity: number;
    readonly recomputePathAfterTicks: number;
}

/**
 * The presenter speed control (a harness *timing* concern, not a sim-model dial).
 * `tickIntervalMs` is the wall-clock gap between ticks; a smaller value runs the
 * sim faster. Like the scenario dials, a change takes effect on the next restart
 * so an in-progress run's cadence — and its interpolation — is not disturbed.
 */
export interface SpeedConfig {
    /** Wall-clock milliseconds between ticks. Smaller = faster. */
    readonly tickIntervalMs?: number;
}

/**
 * Parameters for the `applyPolicy` verb: the WPL policy source text to compile
 * and install. Only the DSL text crosses the wire — the compiled artifact is
 * server-internal (ADR-0017, ADR-0024) and never leaves the harness.
 */
export interface ApplyPolicyParams {
    /** The WPL policy source to compile and install as the live strategy. */
    readonly dsl: string;
}

/**
 * A single diagnostic returned by a failed `applyPolicy` (message + 0-based
 * position). Mirrors the server-internal `PolicyDiagnostic` in `apply.ts`, but
 * declared here so `protocol.ts` stays import-free (it is the sole wire-shape
 * source and must not pull in `apply.ts`).
 */
export interface WirePolicyDiagnostic {
    readonly message: string;
    readonly line: number;
    readonly character: number;
    /** LSP severity (1 = error, 2 = warning, ...); undefined when unset. */
    readonly severity?: number;
}

/**
 * The result of an `applyPolicy` attempt. On success the new strategy is live
 * and `ok` is true; on failure the last-good strategy stays installed and the
 * diagnostics explain what blocked the apply (ADR-0015 last-good stays live).
 */
export type ApplyPolicyResult =
    | { readonly ok: true }
    | {
          readonly ok: false;
          readonly diagnostics: readonly WirePolicyDiagnostic[];
      };

/**
 * Parameters for the `requestImprovement` verb (ADR-0025): the user's verbatim
 * conversational request plus the working-draft policy source the AI should
 * start from. `request` is passed through untouched — the harness owns the fixed
 * six-step workflow, the model owns only the reasoning inside it (ADR-0013).
 */
export interface RequestImprovementParams {
    /** The user's verbatim message ("improve delivery", etc.). */
    readonly request: string;
    /** The current WPL policy source to seed the AI's working draft. */
    readonly policySource: string;
}

/**
 * The named phases of the six-step workflow pushed on the subscribe stream to
 * drive the two-pane auto-switch (ADR-0016, ADR-0025). Mirrors the server-
 * internal `WorkflowPhase` in `agent/workflow.ts`, redeclared here so
 * `protocol.ts` stays import-free. `reported` is terminal for a request.
 */
export type WorkflowPhaseName =
    | "observing"
    | "planning"
    | "editing"
    | "applying"
    | "running"
    | "reported";

/**
 * The four telemetry metric groups on the wire. Mirrors the server-internal
 * `TelemetrySummary` (and its group shapes) in `telemetry.ts`, redeclared here
 * so `protocol.ts` stays import-free (ADR-0017). Reported by `requestImprovement`
 * as the before/after observations. Symptoms only, never a diagnosis (ADR-0014).
 *
 * NOTE: this is a hand-mirror of a server-internal shape — tracked for a
 * single-source refactor (a types-only package) in warehouse-robotics-sim-znh.
 */
export interface WireTelemetrySummary {
    readonly ordersService: {
        readonly fulfilledPerMin: number;
        readonly expiredPerMin: number;
        readonly fulfillmentRatePct: number;
        readonly avgLatencyTicks: number;
    };
    readonly batteryHealth: {
        readonly avgBatteryPct: number;
        readonly chargingCount: number;
        readonly deadCount: number;
        readonly chargerUtilPct: number;
        readonly avgChargerWaitTicks: number;
    };
    readonly throughputFlow: {
        readonly putAwayRate: number;
        readonly storageOccupancyPct: number;
        readonly inboundBacklog: number;
    };
    readonly motionCongestion: {
        readonly robotUtilPct: number;
        readonly blockedEventsPerMin: number;
        readonly avgPathLength: number;
    };
}

/**
 * The step-3 plan / self-correction outcome on the wire. Mirrors the server-
 * internal `PlanStepResult` in `agent/workflow.ts` (see the znh refactor note on
 * {@link WireTelemetrySummary}).
 */
export interface WirePlanStepResult {
    /** The model's final assistant text (its plan rationale). */
    readonly finalText: string;
    /** The tool names the model called in the sub-loop, in order. */
    readonly toolCalls: readonly string[];
    /** How many erroring-write fix attempts were consumed. */
    readonly tries: number;
    /** Whether the final draft compiles clean (no diagnostics). */
    readonly diagnosticsCleared: boolean;
    /** The diagnostics remaining on the draft when the sub-loop ended. */
    readonly remainingDiagnostics: readonly WirePolicyDiagnostic[];
}

/**
 * The result of one `requestImprovement` pass returned as the RPC response
 * (ADR-0025). Mirrors the server-internal `WorkflowResult` in `agent/workflow.ts`
 * (see the znh refactor note on {@link WireTelemetrySummary}). Carries the
 * before/after observations, the plan outcome, and the factual findings report.
 */
export interface WireWorkflowResult {
    /** The user request that kicked off the pass. */
    readonly request: string;
    /** The "before" observation, or null if the sim was not running at step 1. */
    readonly before: WireTelemetrySummary | null;
    /** The "after" observation, or null if the apply was blocked (no restart). */
    readonly after: WireTelemetrySummary | null;
    /** How many ticks the "after" window covers. */
    readonly horizonTicks: number;
    /** The step-3 plan / self-correction outcome. */
    readonly plan: WirePlanStepResult;
    /** Whether the draft compiled and was applied (step 4). */
    readonly applied: boolean;
    /** If the apply was blocked, the diagnostics that blocked it. */
    readonly applyDiagnostics?: readonly WirePolicyDiagnostic[];
    /** The before/after findings narrative (strictly factual — ADR-0014). */
    readonly reportText: string;
    /**
     * The AI's final edited policy source, present only when `applied` is true.
     * The client adopts it into the editor so the visible draft matches what is
     * now running server-side (blocked applies leave the editor untouched).
     */
    readonly editedSource?: string;
}

/** Run status: `running` when the tick loop is live, `stopped`/`idle` otherwise. */
export type HarnessStatus = "idle" | "running" | "stopped";

/** Grid dimensions in cells, carried on every state snapshot. */
export interface GridDims {
    readonly width: number;
    readonly height: number;
}

/** A grid cell coordinate carried on the wire (input slot / dropoff / storage). */
export interface Cell {
    readonly x: number;
    readonly y: number;
}

/**
 * The lifecycle state of a robot under the built-in behavior. Sim 2a's
 * fulfillment (`toPickup`/`toDropoff`) is joined in Sim 2b by the put-away flow
 * (`toInput`/`toStore`), the battery economy (`toCharger`/`charging`), and the
 * terminal `dead` state (an exhausted robot, now a permanent obstacle).
 */
export type RobotActivity =
    | "idle"
    | "toPickup"
    | "toDropoff"
    | "toInput"
    | "toStore"
    | "toCharger"
    | "charging"
    | "dead";

/**
 * A single robot's discrete position at a tick boundary. The renderer
 * interpolates between successive snapshots for smooth motion (ADR-0007); the
 * discrete cell coordinates here are the true state. `activity`/`carrying`
 * expose the built-in flows (Sim 2a/2b) and `battery` the battery economy so
 * the view can render them.
 */
export interface RobotState {
    readonly id: number;
    readonly x: number;
    readonly y: number;
    readonly activity: RobotActivity;
    /** The color of the item the robot is carrying between pickup and dropoff. */
    readonly carrying?: string;
    /** Battery charge in [0, 100]; 0 means the robot is dead. */
    readonly battery: number;
    /**
     * A human-readable label for the policy rule that owned this robot's most
     * recent tick — e.g. `rule "charge when low"` or `default`. Consumed by the
     * debug overlay (toggled with the speed controls) so a presenter can see
     * which rule is steering each bot. Absent before the robot has evaluated a
     * strategy.
     */
    readonly currentRule?: string;
}

/** A storage container placed on the grid, holding a finite list of items. */
export interface StorageState {
    readonly id: number;
    readonly x: number;
    readonly y: number;
    readonly items: readonly string[];
    /** The finite capacity of this container (put-away is bounded). */
    readonly capacity: number;
}

/** A pending fulfillment order requesting an item of a given color. */
export interface OrderState {
    readonly id: number;
    readonly color: string;
    readonly claimed: boolean;
    /** Ticks remaining before this order expires. */
    readonly ttlRemaining: number;
    /** Point value for fulfilling this order. */
    readonly value: number;
}

/** A charger cell; robots occupy it to recharge (scarce, contended). */
export interface ChargerState {
    readonly id: number;
    readonly x: number;
    readonly y: number;
}

/** An inbound item waiting at the input slot to be put away. */
export interface InboundState {
    readonly id: number;
    readonly color: string;
    readonly claimed: boolean;
}

/**
 * A snapshot of harness state returned by `getState` and carried on events. It
 * carries the quantized grid, robot positions, the fixed I/O topology, storage
 * stock and the pending-order queue (Sim 2a), plus the battery economy and the
 * put-away flow's chargers/inbound queue (Sim 2b). Telemetry fields land in
 * later slices.
 */
export interface HarnessState {
    readonly status: HarnessStatus;
    readonly runId?: string;
    /** The pinned seed driving the current workload (ADR-0011). */
    readonly seed: number;
    /** The scenario dials in effect for the current sim (presenter-tunable). */
    readonly scenario: EffectiveScenario;
    /**
     * The wall-clock tick interval in effect for the current run (presenter
     * speed control). Carried on every snapshot so the renderer can time its
     * interpolation to the same cadence the server is ticking at. Applied on the
     * next restart, matching the scenario dials.
     */
    readonly tickIntervalMs: number;
    readonly tick: number;
    readonly grid: GridDims;
    readonly robots: readonly RobotState[];
    /** The fixed input/pickup slot at the top of the grid. */
    readonly inputSlot: Cell;
    /** The fixed output/dropoff zone at the bottom of the grid. */
    readonly dropoff: readonly Cell[];
    /** Storage containers (impassable cells) placed between input and dropoff. */
    readonly storage: readonly StorageState[];
    /** Orders still waiting to be fulfilled. */
    readonly orders: readonly OrderState[];
    /** Charger cells (scarce: fewer than the robot count). */
    readonly chargers: readonly ChargerState[];
    /** Inbound items waiting at the input slot for put-away. */
    readonly inbound: readonly InboundState[];
    /** Cumulative count of orders delivered so far this run. */
    readonly delivered: number;
    /** Cumulative count of inbound items stored (put-away) so far this run. */
    readonly putAway: number;
    /** Cumulative count of orders that expired (TTL elapsed before delivery). */
    readonly expired: number;
    /** Cumulative count of blocked-path events (robot waited due to obstacle). */
    readonly blockedEvents: number;
    /** Sum of fulfillment latencies (ticks from creation to delivery). */
    readonly totalFulfillmentLatency: number;
}

/** A `tick` event: a fresh sim-state snapshot pushed on the subscribe stream. */
export interface TickEvent {
    readonly kind: "tick";
    readonly state: HarnessState;
}

/**
 * A `workflow` event (ADR-0025): a six-step-workflow phase transition pushed on
 * the subscribe stream. The client maps the phase to the two-pane auto-switch
 * (ADR-0016) — it follows the pushed phase rather than inferring AI activity.
 */
export interface WorkflowEvent {
    readonly kind: "workflow";
    readonly phase: WorkflowPhaseName;
}

/** Severity of a {@link LogEvent} — `error` surfaces failures, `info` progress. */
export type LogLevel = "info" | "warn" | "error" | "phase";

/**
 * A `log` event: a human-readable observability line pushed on the subscribe
 * stream as the six-step workflow runs (LLM request/response timing, tool calls,
 * diagnostics, apply outcome). The UI appends these to a scrolling activity feed
 * so a stalling pass is visible; the same lines are printed to the harness
 * stdout. Purely informational — it does NOT drive the auto-switch (that is the
 * phase contract of {@link WorkflowEvent}, ADR-0025), so adding or reshaping log
 * lines never changes UI control flow.
 */
export interface LogEvent {
    readonly kind: "log";
    /** Severity, for styling and filtering in the feed. */
    readonly level: LogLevel;
    /** Wall-clock time the line was emitted, in epoch milliseconds. */
    readonly at: number;
    /** The one-line human-readable message. */
    readonly message: string;
    /** Optional extra structured detail, already stringified for display. */
    readonly detail?: string;
}

/**
 * An `agentDelta` event: an incremental chunk of the plan-step model's assistant
 * text, pushed on the subscribe stream as the LLM streams its response. The UI
 * appends `text` to the in-flight pass's live assistant output so the reasoning
 * is visible token-by-token rather than only at the end. Deltas belong to the
 * single in-flight `requestImprovement` pass (one pass at a time); a terminal
 * {@link WorkflowEvent} `reported` or an {@link AgentCancelledEvent} closes the
 * stream for that pass.
 */
export interface AgentDeltaEvent {
    readonly kind: "agentDelta";
    /** The incremental assistant text to append to the in-flight pass output. */
    readonly text: string;
}

/**
 * An `agentCancelled` event: the confirmation that a {@link RpcMethod}
 * `cancelImprovement` took effect — the in-flight model turn was aborted and the
 * pass stopped where it stood, applying no policy and leaving the draft as-is.
 * Pushed on the subscribe stream so the UI can clear its busy state and stop
 * treating streamed deltas as growing. Terminal for the cancelled pass.
 */
export interface AgentCancelledEvent {
    readonly kind: "agentCancelled";
}

/**
 * A server→client event payload (the `subscribe` stream). A discriminated union
 * on `kind`: `tick` carries sim state; `workflow` carries a phase transition;
 * `log` carries an observability line for the activity feed and stdout;
 * `agentDelta` carries a streamed chunk of the plan-step model output; and
 * `agentCancelled` confirms an in-flight pass was cancelled.
 */
export type HarnessEvent =
    | TickEvent
    | WorkflowEvent
    | LogEvent
    | AgentDeltaEvent
    | AgentCancelledEvent;

/** A client→server request envelope, correlated by `id`. */
export interface RpcRequest {
    readonly id: string;
    readonly method: RpcMethod;
    readonly params?: unknown;
}

/** A structured error returned in an {@link RpcResponse}. */
export interface RpcError {
    readonly code: number;
    readonly message: string;
}

/** A server→client reply to a specific {@link RpcRequest}, matched by `id`. */
export interface RpcResponse {
    readonly id: string;
    readonly result?: unknown;
    readonly error?: RpcError;
}

/**
 * A server→client notification with no correlating id — used for the
 * `subscribe` event stream. The fixed `method` marks it as a notification so a
 * decoder can discriminate it from an {@link RpcResponse}.
 */
export interface RpcNotification {
    readonly method: "event";
    readonly params: HarnessEvent;
}

/** Any message that may travel over the wire in either direction. */
export type RpcMessage = RpcRequest | RpcResponse | RpcNotification;

/** Standard error codes (loosely following JSON-RPC conventions). */
export const RPC_PARSE_ERROR = -32700;
export const RPC_INVALID_REQUEST = -32600;
export const RPC_METHOD_NOT_FOUND = -32601;

/** The set of valid request methods, for runtime validation. */
const RPC_METHODS: ReadonlySet<string> = new Set<RpcMethod>([
    "startRun",
    "stopRun",
    "restartRun",
    "resetRun",
    "getState",
    "subscribe",
    "setScenario",
    "setSpeed",
    "reseed",
    "applyPolicy",
    "requestImprovement",
    "cancelImprovement",
]);

/** The outcome of {@link decode}: either a typed message or a parse failure. */
export type DecodedMessage =
    | { readonly ok: true; readonly message: RpcMessage }
    | { readonly ok: false; readonly error: RpcError };

/**
 * Serialize a protocol message to a JSON string for transport.
 *
 * @param message the message to encode
 * @returns the JSON wire representation
 */
export function encode(message: RpcMessage): string {
    return JSON.stringify(message);
}

/**
 * Parse a raw wire string into a protocol message without ever throwing, so a
 * malformed frame becomes a structured error rather than crashing the socket
 * handler. Only shallow shape checks are performed — enough to route safely.
 *
 * @param raw the raw string received on the socket
 * @returns a discriminated union: the decoded message or a parse error
 */
export function decode(raw: string): DecodedMessage {
    let parsed: unknown;
    try {
        parsed = JSON.parse(raw);
    } catch {
        return {
            ok: false,
            error: { code: RPC_PARSE_ERROR, message: "invalid JSON" },
        };
    }

    if (typeof parsed !== "object" || parsed === null) {
        return {
            ok: false,
            error: {
                code: RPC_INVALID_REQUEST,
                message: "message must be an object",
            },
        };
    }

    const candidate = parsed as Record<string, unknown>;

    // a request carries a string method drawn from the fixed method set.
    if (
        typeof candidate["method"] === "string" &&
        candidate["method"] !== "event"
    ) {
        if (typeof candidate["id"] !== "string") {
            return {
                ok: false,
                error: {
                    code: RPC_INVALID_REQUEST,
                    message: "request requires a string id",
                },
            };
        }
        if (!RPC_METHODS.has(candidate["method"])) {
            return {
                ok: false,
                error: {
                    code: RPC_METHOD_NOT_FOUND,
                    message: `unknown method: ${candidate["method"]}`,
                },
            };
        }
        return { ok: true, message: parsed as RpcRequest };
    }

    // an event notification carries method === "event".
    if (candidate["method"] === "event") {
        return { ok: true, message: parsed as RpcNotification };
    }

    // otherwise treat a string id as a response envelope.
    if (typeof candidate["id"] === "string") {
        return { ok: true, message: parsed as RpcResponse };
    }

    return {
        ok: false,
        error: {
            code: RPC_INVALID_REQUEST,
            message: "unrecognized message shape",
        },
    };
}
