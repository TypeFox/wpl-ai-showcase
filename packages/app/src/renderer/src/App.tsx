import { useCallback, useEffect, useRef, useState } from "react";
import { LeftPanel } from "./components/LeftPanel";
import { TabbedSurface } from "./components/TabbedSurface";
import { HarnessProvider, useHarness } from "./harness/HarnessProvider";
import { PolicyProvider } from "./shell/policySource";
import { DEFAULT_TAB, type RightTab, tabForPhase } from "./shell/tabState";

const MIN_LEFT_WIDTH = 200;
const MAX_LEFT_WIDTH = 700;
const DEFAULT_LEFT_WIDTH = 320;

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
    const [leftWidth, setLeftWidth] = useState(DEFAULT_LEFT_WIDTH);
    const dragging = useRef(false);
    const startX = useRef(0);
    const startWidth = useRef(DEFAULT_LEFT_WIDTH);

    useEffect(() => {
        if (phase === null) {
            return;
        }
        const target = tabForPhase(phase);
        if (target !== null) {
            setActiveTab(target);
        }
    }, [phase]);

    const onDividerPointerDown = useCallback(
        (event: React.PointerEvent<HTMLDivElement>) => {
            event.currentTarget.setPointerCapture(event.pointerId);
            dragging.current = true;
            startX.current = event.clientX;
            startWidth.current = leftWidth;
        },
        [leftWidth],
    );

    const onDividerPointerMove = useCallback(
        (event: React.PointerEvent<HTMLDivElement>) => {
            if (!dragging.current) {
                return;
            }
            const delta = event.clientX - startX.current;
            const next = Math.min(
                MAX_LEFT_WIDTH,
                Math.max(MIN_LEFT_WIDTH, startWidth.current + delta),
            );
            setLeftWidth(next);
        },
        [],
    );

    const onDividerPointerUp = useCallback(
        (event: React.PointerEvent<HTMLDivElement>) => {
            event.currentTarget.releasePointerCapture(event.pointerId);
            dragging.current = false;
        },
        [],
    );

    return (
        <div className="app-shell" data-testid="app-shell">
            <LeftPanel
                style={{ width: leftWidth, flex: `0 0 ${leftWidth}px` }}
            />
            <div
                className="resize-divider"
                onPointerDown={onDividerPointerDown}
                onPointerMove={onDividerPointerMove}
                onPointerUp={onDividerPointerUp}
            />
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
