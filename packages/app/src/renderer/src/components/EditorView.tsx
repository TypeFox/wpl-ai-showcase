import { useEffect, useRef } from "react";
import { DEFAULT_POLICY } from "../shell/defaultPolicy";
import { startWplEditor, type WplEditorHandle } from "../editor/wplEditor";

/**
 * The Monaco-based policy editor view. Mounts the WPL editor stack
 * (monaco-languageclient extended mode) into a container ref: TextMate
 * highlighting plus live diagnostics from the in-browser Langium language
 * server running in a web-worker (ADR-0016, ADR-0017). All the wiring lives in
 * `startWplEditor`; this component only owns the mount lifecycle.
 */
export function EditorView(): React.JSX.Element {
    const containerRef = useRef<HTMLDivElement>(null);

    useEffect(() => {
        const container = containerRef.current;
        if (!container) {
            return;
        }
        // guard against React StrictMode's double-invoke and async teardown:
        // if the effect is cleaned up before the editor finishes booting, we
        // still dispose the handle once it resolves.
        let disposed = false;
        let handle: WplEditorHandle | undefined;
        void startWplEditor(container, DEFAULT_POLICY).then((started) => {
            handle = started;
            if (disposed) {
                void handle.dispose();
            }
        });
        return () => {
            disposed = true;
            if (handle) {
                void handle.dispose();
            }
        };
    }, []);

    return (
        <div
            className="editor-view"
            data-testid="editor-view"
            ref={containerRef}
        />
    );
}
