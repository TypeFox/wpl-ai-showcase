import { useEffect, useRef } from "react";
import { usePolicySource } from "../shell/policySource";
import { startWplEditor, type WplEditorHandle } from "../editor/wplEditor";

/**
 * The Monaco-based policy editor view. Mounts the WPL editor stack
 * (monaco-languageclient extended mode) into a container ref: TextMate
 * highlighting plus live diagnostics from the in-browser Langium language
 * server running in a web-worker (ADR-0016, ADR-0017). All the wiring lives in
 * `startWplEditor`; this component only owns the mount lifecycle.
 *
 * The editor seeds from the shared working-draft source and reports every edit
 * back to it (48a.4), so the draft survives this view unmounting on a tab
 * switch and the left-panel "ask the agent" input sends the live text.
 */
export function EditorView(): React.JSX.Element {
    const containerRef = useRef<HTMLDivElement>(null);
    const { policySource, setPolicySource } = usePolicySource();

    // capture the seed + setter in refs so the boot effect stays mount-once:
    // it must NOT re-run on every keystroke (which would re-boot the editor),
    // yet a remount (tab switch) must seed from the CURRENT draft, not the
    // original default.
    const seedRef = useRef(policySource);
    seedRef.current = policySource;
    const onChangeRef = useRef(setPolicySource);
    onChangeRef.current = setPolicySource;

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
        void startWplEditor(container, seedRef.current, (text) =>
            onChangeRef.current(text),
        ).then((started) => {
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
