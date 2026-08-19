import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { ChatHistory } from "../src/renderer/src/components/ChatHistory";

// the ChatHistory feed renders the streamed plan-step text live as a transient
// row above the busy spinner (the token-by-token reasoning), separate from the
// persisted observability log rows.

describe("ChatHistory streaming row", () => {
    it("renders nothing when empty, not busy, and no streamed text", () => {
        const { container } = render(<ChatHistory entries={[]} />);
        expect(container.firstChild).toBeNull();
    });

    it("shows the live streamed text as a transient row", () => {
        render(
            <ChatHistory
                entries={[]}
                busy={true}
                streamingText="Prioritizing put-away over idle"
            />,
        );
        const row = screen.getByTestId("workflow-log-stream");
        expect(row.textContent).toContain("Prioritizing put-away over idle");
        // the busy spinner row is still present alongside the streamed text.
        expect(screen.getByTestId("workflow-log-busy")).not.toBeNull();
    });

    it("keeps the streamed text visible after busy clears (frozen on cancel)", () => {
        render(
            <ChatHistory
                entries={[]}
                busy={false}
                streamingText="partial reasoning"
            />,
        );
        expect(screen.getByTestId("workflow-log-stream").textContent).toContain(
            "partial reasoning",
        );
        expect(screen.queryByTestId("workflow-log-busy")).toBeNull();
    });
});
