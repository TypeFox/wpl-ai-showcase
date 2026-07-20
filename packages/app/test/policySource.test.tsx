import { describe, expect, it } from "vitest";
import { render, screen, act } from "@testing-library/react";
import {
    PolicyProvider,
    usePolicySource,
} from "../src/renderer/src/shell/policySource";
import { DEFAULT_POLICY } from "../src/renderer/src/shell/defaultPolicy";

// a probe component that surfaces the shared source and a way to mutate it, so
// we can assert the provider seeds from the default and tracks edits.
function Probe(): React.JSX.Element {
    const { policySource, setPolicySource } = usePolicySource();
    return (
        <div>
            <span data-testid="src">{policySource}</span>
            <button
                type="button"
                onClick={() => setPolicySource("rule x when isCharging() {}")}
            >
                edit
            </button>
        </div>
    );
}

describe("policySource", () => {
    it("seeds from DEFAULT_POLICY and tracks edits", () => {
        render(
            <PolicyProvider>
                <Probe />
            </PolicyProvider>,
        );
        expect(screen.getByTestId("src").textContent).toBe(DEFAULT_POLICY);

        act(() => {
            screen.getByText("edit").click();
        });
        expect(screen.getByTestId("src").textContent).toBe(
            "rule x when isCharging() {}",
        );
    });

    it("throws when used outside a PolicyProvider", () => {
        // suppress the expected React error-boundary console noise.
        const spy = console.error;
        console.error = () => undefined;
        try {
            expect(() => render(<Probe />)).toThrow(
                /usePolicySource must be used within a PolicyProvider/,
            );
        } finally {
            console.error = spy;
        }
    });
});
