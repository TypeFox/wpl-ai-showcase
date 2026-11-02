import { RIGHT_TABS, tabLabel, type RightTab } from "../shell/tabState";
import { useSimRun } from "../sim/useSimRun";
import { SimView } from "./SimView";
import { EditorView } from "./EditorView";

interface TabbedSurfaceProps {
    activeTab: RightTab;
    onSelectTab: (tab: RightTab) => void;
}

/**
 * The right pane: a single tabbed surface showing the 3D sim XOR the Monaco
 * policy editor. The metrics overlay lives inside the sim view, so it is
 * shown over the sim only (ADR-0016).
 *
 * @param activeTab the currently displayed surface.
 * @param onSelectTab called when the user picks a tab.
 */
export function TabbedSurface({
    activeTab,
    onSelectTab,
}: TabbedSurfaceProps): React.JSX.Element {
    // the sim run is owned here so it survives switching to the editor tab.
    const simRun = useSimRun();
    return (
        <div className="tabbed-surface" data-testid="tabbed-surface">
            <div className="tab-bar" role="tablist">
                {RIGHT_TABS.map((tab) => (
                    <button
                        key={tab}
                        type="button"
                        role="tab"
                        aria-selected={tab === activeTab}
                        className={tab === activeTab ? "tab tab-active" : "tab"}
                        onClick={() => onSelectTab(tab)}
                    >
                        {tabLabel(tab)}
                    </button>
                ))}
            </div>
            <div className="tab-content">
                {activeTab === "sim" ? (
                    <SimView simRun={simRun} />
                ) : (
                    <EditorView />
                )}
            </div>
        </div>
    );
}
