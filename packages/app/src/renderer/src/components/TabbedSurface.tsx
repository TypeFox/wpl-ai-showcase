import {
    RIGHT_TABS,
    isOverlayVisible,
    tabLabel,
    type RightTab,
} from "../shell/tabState";
import { SimView } from "./SimView";
import { EditorView } from "./EditorView";
import { MetricsOverlay } from "./MetricsOverlay";

interface TabbedSurfaceProps {
    activeTab: RightTab;
    onSelectTab: (tab: RightTab) => void;
}

/**
 * The right pane: a single tabbed surface showing the 3D sim XOR the Monaco
 * policy editor, with the metrics overlay pinned over the sim only (ADR-0016).
 *
 * @param activeTab the currently displayed surface.
 * @param onSelectTab called when the user picks a tab.
 */
export function TabbedSurface({
    activeTab,
    onSelectTab,
}: TabbedSurfaceProps): React.JSX.Element {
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
                {activeTab === "sim" ? <SimView /> : <EditorView />}
                {isOverlayVisible(activeTab) ? <MetricsOverlay /> : null}
            </div>
        </div>
    );
}
