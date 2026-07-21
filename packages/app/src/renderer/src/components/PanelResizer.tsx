import { useCallback, useEffect, useRef } from "react";
import { clampLeftPanelWidth } from "../shell/panelWidth";

interface PanelResizerProps {
    /** Current left-panel width in pixels. */
    readonly width: number;
    /** Commit a new (already-unclamped) width; clamping happens here. */
    readonly onResize: (width: number) => void;
}

/**
 * A vertical drag handle sitting between the left control panel and the right
 * pane. Dragging it left/right sets the left panel's width; the right pane
 * flexes to fill the rest. Pure clamping lives in `shell/panelWidth.ts` so the
 * bounds are unit-testable without a DOM.
 */
export function PanelResizer({
    width,
    onResize,
}: PanelResizerProps): React.JSX.Element {
    // track the pointer origin so a drag is relative to where it started
    const dragOrigin = useRef<{ x: number; width: number } | null>(null);

    const handlePointerMove = useCallback(
        (event: PointerEvent) => {
            const origin = dragOrigin.current;
            if (origin === null) {
                return;
            }
            const delta = event.clientX - origin.x;
            onResize(clampLeftPanelWidth(origin.width + delta));
        },
        [onResize],
    );

    const handlePointerUp = useCallback(() => {
        dragOrigin.current = null;
        document.body.style.cursor = "";
        document.body.style.userSelect = "";
    }, []);

    // attach/detach the window-level listeners only while a drag is active
    useEffect(() => {
        window.addEventListener("pointermove", handlePointerMove);
        window.addEventListener("pointerup", handlePointerUp);
        return () => {
            window.removeEventListener("pointermove", handlePointerMove);
            window.removeEventListener("pointerup", handlePointerUp);
        };
    }, [handlePointerMove, handlePointerUp]);

    const handlePointerDown = useCallback(
        (event: React.PointerEvent) => {
            dragOrigin.current = { x: event.clientX, width };
            // keep the cursor consistent and suppress text selection mid-drag
            document.body.style.cursor = "col-resize";
            document.body.style.userSelect = "none";
        },
        [width],
    );

    return (
        <div
            className="panel-resizer"
            data-testid="panel-resizer"
            role="separator"
            aria-orientation="vertical"
            onPointerDown={handlePointerDown}
        />
    );
}
