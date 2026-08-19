import { APIUserAbortError } from "@anthropic-ai/sdk";
import type { Message } from "@anthropic-ai/sdk/resources/messages";
import type { MessageStreamLike } from "../src/agent/agent-loop.js";

/**
 * Build a {@link MessageStreamLike} test double from a fully-formed {@link
 * Message}. Text blocks are replayed to `on("text", ...)` listeners as a single
 * delta each (enough to exercise the plan step's delta forwarding), then
 * `finalMessage()` resolves with the message. Deltas are flushed on the
 * microtask queue so a listener registered synchronously after `stream(...)`
 * still receives them (mirrors the SDK, which emits after the caller returns).
 */
export function scriptedStream(message: Message): MessageStreamLike {
    const textListeners: Array<(textDelta: string) => void> = [];
    const texts = message.content
        .filter((block) => block.type === "text")
        .map((block) => block.text);

    return {
        on(event: "text", listener: (textDelta: string) => void) {
            if (event === "text") {
                textListeners.push(listener);
            }
            return this;
        },
        finalMessage(): Promise<Message> {
            return Promise.resolve().then(() => {
                for (const text of texts) {
                    for (const listener of textListeners) {
                        listener(text);
                    }
                }
                return message;
            });
        },
    };
}

/**
 * Build a {@link MessageStreamLike} whose `finalMessage()` rejects with an
 * AbortError-named error — the shape the SDK produces when a signalled stream is
 * aborted. Used to drive the plan step's cancellation path in tests.
 */
export function abortingStream(): MessageStreamLike {
    return {
        on() {
            return this;
        },
        finalMessage(): Promise<Message> {
            const error = new Error("Request was aborted.");
            error.name = "AbortError";
            return Promise.reject(error);
        },
    };
}

/**
 * Build a {@link MessageStreamLike} whose `finalMessage()` rejects with the
 * SDK's real {@link APIUserAbortError} — the shape a genuinely signalled stream
 * produces. Unlike {@link abortingStream}, this error's `name` is the inherited
 * `"Error"` (the SDK never sets it), so it is detectable only by `instanceof`.
 * Guards the regression where a name-only abort check let this shape escape and
 * left the UI stuck on the last-emitted phase.
 */
export function apiAbortingStream(): MessageStreamLike {
    return {
        on() {
            return this;
        },
        finalMessage(): Promise<Message> {
            return Promise.reject(new APIUserAbortError());
        },
    };
}

/**
 * Build a {@link MessageStreamLike} that hangs until the given {@link
 * AbortSignal} fires, then rejects with an AbortError — mirroring the SDK's
 * behavior for a long turn cancelled mid-stream. Used by the server integration
 * test to keep a `requestImprovement` pass genuinely in flight while a
 * `cancelImprovement` frame is delivered on the same socket.
 */
export function hangUntilAbort(signal: AbortSignal): MessageStreamLike {
    return {
        on() {
            return this;
        },
        finalMessage(): Promise<Message> {
            return new Promise<Message>((_resolve, reject) => {
                const fail = (): void => {
                    const error = new Error("Request was aborted.");
                    error.name = "AbortError";
                    reject(error);
                };
                if (signal.aborted) {
                    fail();
                    return;
                }
                signal.addEventListener("abort", fail, { once: true });
            });
        },
    };
}
