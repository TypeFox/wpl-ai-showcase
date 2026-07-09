// the wire protocol for the harness seam (ADR-0017). This module is the single
// source of truth for the message shapes exchanged over the WebSocket. It has
// ZERO imports — no node, no DOM, no electron — so it can be imported by the
// node server AND, type-only, by the browser client without leaking either
// environment into the other.
//
// The surface is deliberately COARSE and stable: session/control verbs plus a
// subscribe/event stream. It is NOT a remoting of the seven ADR-0012 AI tools;
// those stay server-internal inside the harness loop.

/** The coarse, fixed set of request methods the client may call. */
export type RpcMethod = "startRun" | "stopRun" | "getState" | "subscribe";

/** Run status: `running` when the tick loop is live, `stopped`/`idle` otherwise. */
export type HarnessStatus = "idle" | "running" | "stopped";

/** Grid dimensions in cells, carried on every state snapshot. */
export interface GridDims {
    readonly width: number;
    readonly height: number;
}

/**
 * A single robot's discrete position at a tick boundary. The renderer
 * interpolates between successive snapshots for smooth motion (ADR-0007); the
 * discrete cell coordinates here are the true state.
 */
export interface RobotState {
    readonly id: number;
    readonly x: number;
    readonly y: number;
}

/**
 * A snapshot of harness state returned by `getState` and carried on events. For
 * the walking skeleton this carries the quantized grid and robot positions; the
 * order/battery/telemetry fields land in later slices.
 */
export interface HarnessState {
    readonly status: HarnessStatus;
    readonly runId?: string;
    readonly tick: number;
    readonly grid: GridDims;
    readonly robots: readonly RobotState[];
}

/** A server→client event payload (the `subscribe` stream). Stubbed for now. */
export interface HarnessEvent {
    readonly kind: "tick";
    readonly state: HarnessState;
}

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
    "getState",
    "subscribe",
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
