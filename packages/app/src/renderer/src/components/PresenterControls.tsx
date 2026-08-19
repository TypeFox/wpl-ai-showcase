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
    /**
     * Whether an AI improvement pass is in flight. When locked the controls are
     * greyed out and disabled so the presenter cannot poke the scenario or
     * reseed mid-pass (a pass restarts the sim + applies the edited policy).
     */
    readonly locked?: boolean;
    /** Re-roll the workload seed (presenter-only). */
    readonly onReseed: () => void;
    /** Apply edited dials (pushes the config and restarts to take effect). */
    readonly onSetScenario: (config: ScenarioConfig) => void;
}

/**
 * The presenter scenario dials and the user-only reseed button. Local form state
 * holds the edited dials; `Apply` pushes them over the seam and restarts the
 * run so the new dials take effect immediately. Reseed re-rolls the pinned seed.
 *
 * @param props the current seed/scenario plus the reseed/apply callbacks
 */
export function PresenterControls({
    seed,
    scenario,
    enabled,
    locked = false,
    onReseed,
    onSetScenario,
}: PresenterControlsProps): React.JSX.Element {
    const [edits, setEdits] = useState<ScenarioConfig>({});
    // when collapsed only the header row shows, freeing the sim view behind it.
    const [collapsed, setCollapsed] = useState(false);

    // controls are usable only when connected and not locked by a running pass.
    const interactive = enabled && !locked;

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
        <div
            className="presenter-controls"
            data-testid="presenter-controls"
            data-locked={locked ? "" : undefined}
            data-collapsed={collapsed ? "" : undefined}
        >
            <div className="presenter-seed" data-testid="presenter-seed">
                <button
                    type="button"
                    className="presenter-collapse-button"
                    data-testid="presenter-collapse-button"
                    aria-expanded={!collapsed}
                    aria-label={
                        collapsed ? "Expand controls" : "Collapse controls"
                    }
                    title={collapsed ? "Expand controls" : "Collapse controls"}
                    onClick={() => setCollapsed((prev) => !prev)}
                >
                    {collapsed ? "▸" : "▾"}
                </button>
                <span className="presenter-seed-label">Seed</span>
                <span className="presenter-seed-value">{seed}</span>
                <button
                    type="button"
                    className="reseed-button"
                    data-testid="reseed-button"
                    disabled={!interactive}
                    onClick={onReseed}
                >
                    Reseed
                </button>
            </div>
            {!collapsed && (
                <>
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
                                    disabled={!interactive}
                                    onChange={(e) =>
                                        onChange(dial.key, e.target.value)
                                    }
                                />
                            </label>
                        ))}
                    </div>
                    <button
                        type="button"
                        className="apply-scenario-button"
                        data-testid="apply-scenario-button"
                        disabled={!interactive}
                        onClick={apply}
                    >
                        Apply
                    </button>
                </>
            )}
        </div>
    );
}
