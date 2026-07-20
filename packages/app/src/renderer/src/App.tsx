import { useEffect, useState } from "react";
import { LeftPanel } from "./components/LeftPanel";
import { TabbedSurface } from "./components/TabbedSurface";
import { HarnessProvider, useHarness } from "./harness/HarnessProvider";
import { PolicyProvider } from "./shell/policySource";
import { DEFAULT_TAB, type RightTab, tabForPhase } from "./shell/tabState";

/**
 * The two-pane shell body: the AI/control panel on the left and the
 * sim-or-editor tabbed surface on the right (ADR-0016). The right pane
 * auto-switches to follow the AI's workflow phase (ADR-0025): each new phase
 * that maps to a pane re-asserts the active tab, while the user can still toggle
 * manually between transitions.
 */
function Shell(): React.JSX.Element {
    const { phase } = useHarness();
    const [activeTab, setActiveTab] = useState<RightTab>(DEFAULT_TAB);

    useEffect(() => {
        if (phase === null) {
            return;
        }
        const target = tabForPhase(phase);
        if (target !== null) {
            setActiveTab(target);
        }
    }, [phase]);

    return (
        <div className="app-shell" data-testid="app-shell">
            <LeftPanel />
            <main className="right-pane">
                <TabbedSurface
                    activeTab={activeTab}
                    onSelectTab={setActiveTab}
                />
            </main>
        </div>
    );
}

/**
 * The application root: owns the single shared harness connection (ADR-0017)
 * and renders the two-pane shell beneath it.
 */
export function App(): React.JSX.Element {
    return (
        <HarnessProvider>
            <PolicyProvider>
                <Shell />
            </PolicyProvider>
        </HarnessProvider>
    );
}
