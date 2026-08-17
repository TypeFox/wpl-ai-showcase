import { useEffect, useRef } from "react";
import { useHarness } from "../harness/HarnessProvider";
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
 *
 * It also adopts external changes to the shared draft: when the AI applies an
 * edit, the left panel writes the edited source into the draft and this view
 * pushes it into the live Monaco model, keeping the visible editor in sync with
 * what is now running server-side. User keystrokes originate from the editor, so
 * the model already matches the draft and the write-back is a no-op for those.
 */
export function EditorView(): React.JSX.Element {
    const containerRef = useRef<HTMLDivElement>(null);
    const { policySource, setPolicySource } = usePolicySource();
    // lock the editor read-only while an AI pass runs: it applies its own edited
    // source, so user edits mid-pass would fight the write-back (ADR-0015).
    const { busy } = useHarness();
    const busyRef = useRef(busy);
    busyRef.current = busy;

    // capture the seed + setter in refs so the boot effect stays mount-once:
    // it must NOT re-run on every keystroke (which would re-boot the editor),
    // yet a remount (tab switch) must seed from the CURRENT draft, not the
    // original default.
    const seedRef = useRef(policySource);
    seedRef.current = policySource;
    const onChangeRef = useRef(setPolicySource);
    onChangeRef.current = setPolicySource;
    // the resolved editor handle, kept for the write-back effect below.
    const handleRef = useRef<WplEditorHandle | undefined>(undefined);

    useEffect(() => {
        const container = containerRef.current;
        if (!container) {
            return;
        }
        // guard against React StrictMode's double-invoke and async teardown:
        // if the effect is cleaned up before the editor finishes booting, we
        // still dispose the handle once it resolves.
        let disposed = false;
        void startWplEditor(container, seedRef.current, (text) =>
            onChangeRef.current(text),
        ).then((started) => {
            if (disposed) {
                void started.dispose();
                return;
            }
            handleRef.current = started;
            // adopt any draft change that landed while the editor was booting
            // (e.g. an AI apply resolved before mount finished).
            started.setText(seedRef.current);
            // apply the current lock state (a pass may already be in flight).
            started.setReadOnly(busyRef.current);
        });
        return () => {
            disposed = true;
            if (handleRef.current) {
                void handleRef.current.dispose();
                handleRef.current = undefined;
            }
        };
    }, []);

    // write external draft changes into the live model. setText is a no-op when
    // the model already matches (user keystrokes), so this only fires for edits
    // that came from outside the editor — namely the AI's applied policy.
    useEffect(() => {
        handleRef.current?.setText(policySource);
    }, [policySource]);

    // toggle the editor read-only as the pass starts/ends. A no-op before the
    // editor finishes booting (the boot .then applies the current state).
    useEffect(() => {
        handleRef.current?.setReadOnly(busy);
    }, [busy]);

    return (
        <div
            className="editor-view"
            data-testid="editor-view"
            data-locked={busy ? "" : undefined}
            ref={containerRef}
        />
    );
}
