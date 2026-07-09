import { useState } from "react";
import { LeftPanel } from "./components/LeftPanel";
import { TabbedSurface } from "./components/TabbedSurface";
import { DEFAULT_TAB, type RightTab } from "./shell/tabState";

/**
 * The two-pane application shell: the AI/control panel on the left and the
 * sim-or-editor tabbed surface on the right (ADR-0016). Automatic tab-switching
 * that follows AI activity lands with the agent loop; for now the tab is
 * user-driven.
 */
export function App(): React.JSX.Element {
    const [activeTab, setActiveTab] = useState<RightTab>(DEFAULT_TAB);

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
