import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import type { EffectiveScenario } from "wpl-harness-server/protocol";
import { PresenterControls } from "../src/renderer/src/components/PresenterControls";

const scenario: EffectiveScenario = {
    robotCount: 8,
    chargerCount: 3,
    batteryDrainPerTick: 0.2,
    chargePerTick: 5,
    storageCapacity: 1,
    orderTtlTicks: 200,
    orderCount: 12,
    storageContainerCount: 24,
    carryCapacity: 1,
    recomputePathAfterTicks: 8,
};

describe("PresenterControls", () => {
    it("shows the pinned seed and calls onReseed when reseed is clicked", () => {
        const onReseed = vi.fn();
        render(
            <PresenterControls
                seed={7}
                scenario={scenario}
                enabled
                onReseed={onReseed}
                onSetScenario={vi.fn()}
            />,
        );
        expect(screen.getByTestId("presenter-seed").textContent).toContain("7");
        fireEvent.click(screen.getByTestId("reseed-button"));
        expect(onReseed).toHaveBeenCalledTimes(1);
    });

    it("renders a dial for every presenter parameter", () => {
        render(
            <PresenterControls
                seed={1}
                scenario={scenario}
                enabled
                onReseed={vi.fn()}
                onSetScenario={vi.fn()}
            />,
        );
        // all eight dials from the acceptance criteria are present.
        for (const key of [
            "orderTtlTicks",
            "batteryDrainPerTick",
            "chargePerTick",
            "robotCount",
            "chargerCount",
            "orderCount",
            "storageContainerCount",
            "carryCapacity",
        ]) {
            expect(screen.getByTestId(`dial-${key}`)).toBeTruthy();
        }
    });

    it("applies only the edited dials on Apply", () => {
        const onSetScenario = vi.fn();
        render(
            <PresenterControls
                seed={1}
                scenario={scenario}
                enabled
                onReseed={vi.fn()}
                onSetScenario={onSetScenario}
            />,
        );
        fireEvent.change(screen.getByTestId("dial-robotCount"), {
            target: { value: "4" },
        });
        fireEvent.change(screen.getByTestId("dial-orderCount"), {
            target: { value: "6" },
        });
        fireEvent.click(screen.getByTestId("apply-scenario-button"));
        expect(onSetScenario).toHaveBeenCalledWith({
            robotCount: 4,
            orderCount: 6,
        });
    });

    it("disables and greys out all controls when locked by a running pass", () => {
        render(
            <PresenterControls
                seed={1}
                scenario={scenario}
                enabled
                locked
                onReseed={vi.fn()}
                onSetScenario={vi.fn()}
            />,
        );
        // even though connected (enabled), the running pass locks every control.
        expect(
            screen.getByTestId("reseed-button").hasAttribute("disabled"),
        ).toBe(true);
        expect(
            screen
                .getByTestId("apply-scenario-button")
                .hasAttribute("disabled"),
        ).toBe(true);
        expect(
            screen.getByTestId("dial-robotCount").hasAttribute("disabled"),
        ).toBe(true);
        // the container carries the visual-lock marker the CSS greys out.
        expect(
            screen
                .getByTestId("presenter-controls")
                .hasAttribute("data-locked"),
        ).toBe(true);
    });

    it("disables all controls when not connected", () => {
        render(
            <PresenterControls
                seed={1}
                scenario={scenario}
                enabled={false}
                onReseed={vi.fn()}
                onSetScenario={vi.fn()}
            />,
        );
        expect(
            screen.getByTestId("reseed-button").hasAttribute("disabled"),
        ).toBe(true);
        expect(
            screen
                .getByTestId("apply-scenario-button")
                .hasAttribute("disabled"),
        ).toBe(true);
        expect(
            screen.getByTestId("dial-robotCount").hasAttribute("disabled"),
        ).toBe(true);
    });
});
