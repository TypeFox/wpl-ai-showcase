import { useState } from "react";
import type {
    EffectiveScenario,
    ScenarioConfig,
} from "wpl-harness-server/protocol";

// the presenter-only control surface (ADR-0011, IMPL-PART-2-RESOLVED.md §2): the
// scenario dials that manufacture pressure plus the user-only "reseed" button
// that re-rolls the workload. These are deliberately NOT part of the AI tool
// surface — the human decides when conditions change so the AI always faces a
// stated, constant workload. Dial edits take effect on the next Run (restart).

/** One tunable scenario dial: its label, config key, and step for the input. */
interface Dial {
    readonly key: keyof ScenarioConfig;
    readonly label: string;
    readonly step: number;
    readonly min: number;
}

/**
 * The presenter dials, in a fixed display order. Every parameter listed in the
 * Sim 2c-2 acceptance criteria is here: order TTL, battery drain, recharge rate,
 * robots, chargers, incoming orders, storage containers, and carry capacity.
 */
const DIALS: readonly Dial[] = [
    { key: "orderTtlTicks", label: "Order TTL (ticks)", step: 10, min: 1 },
    {
        key: "batteryDrainPerTick",
        label: "Battery drain / tick",
        step: 0.1,
        min: 0,
    },
    { key: "chargePerTick", label: "Recharge / tick", step: 1, min: 1 },
    { key: "robotCount", label: "Robots", step: 1, min: 1 },
    { key: "chargerCount", label: "Chargers", step: 1, min: 1 },
    { key: "orderCount", label: "Incoming orders", step: 1, min: 1 },
    {
        key: "storageContainerCount",
        label: "Storage containers",
        step: 1,
        min: 1,
    },
    { key: "carryCapacity", label: "Carry capacity", step: 1, min: 1 },
];

interface PresenterControlsProps {
    /** The pinned seed driving the current workload. */
    readonly seed: number;
    /** The dials currently in effect (used as the form's initial values). */
    readonly scenario: EffectiveScenario;
    /** Whether the control surface is reachable (connected to the harness). */
    readonly enabled: boolean;
    /** Re-roll the workload seed (presenter-only). */
    readonly onReseed: () => void;
    /** Apply edited dials (takes effect on the next Run). */
    readonly onSetScenario: (config: ScenarioConfig) => void;
}

/**
 * The presenter scenario dials and the user-only reseed button. Local form state
 * holds the edited dials; `Apply` pushes them over the seam and the harness
 * applies them on the next restart. Reseed re-rolls the pinned seed immediately.
 *
 * @param props the current seed/scenario plus the reseed/apply callbacks
 */
export function PresenterControls({
    seed,
    scenario,
    enabled,
    onReseed,
    onSetScenario,
}: PresenterControlsProps): React.JSX.Element {
    const [edits, setEdits] = useState<ScenarioConfig>({});

    // the shown value is an in-flight edit if present, else the effective dial.
    const dialValue = (key: keyof ScenarioConfig): number =>
        edits[key] ?? scenario[key as keyof EffectiveScenario];

    const onChange = (key: keyof ScenarioConfig, raw: string): void => {
        const value = Number.parseFloat(raw);
        if (Number.isNaN(value)) {
            return;
        }
        setEdits((prev) => ({ ...prev, [key]: value }));
    };

    const apply = (): void => {
        onSetScenario(edits);
        setEdits({});
    };

    return (
        <div className="presenter-controls" data-testid="presenter-controls">
            <div className="presenter-seed" data-testid="presenter-seed">
                <span className="presenter-seed-label">Seed</span>
                <span className="presenter-seed-value">{seed}</span>
                <button
                    type="button"
                    className="reseed-button"
                    data-testid="reseed-button"
                    disabled={!enabled}
                    onClick={onReseed}
                >
                    Reseed
                </button>
            </div>
            <div className="presenter-dials">
                {DIALS.map((dial) => (
                    <label key={dial.key} className="presenter-dial">
                        <span className="presenter-dial-label">
                            {dial.label}
                        </span>
                        <input
                            type="number"
                            data-testid={`dial-${dial.key}`}
                            min={dial.min}
                            step={dial.step}
                            value={dialValue(dial.key)}
                            disabled={!enabled}
                            onChange={(e) => onChange(dial.key, e.target.value)}
                        />
                    </label>
                ))}
            </div>
            <button
                type="button"
                className="apply-scenario-button"
                data-testid="apply-scenario-button"
                disabled={!enabled}
                onClick={apply}
            >
                Apply (restart to take effect)
            </button>
        </div>
    );
}
