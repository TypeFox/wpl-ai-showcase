import Editor, { loader } from "@monaco-editor/react";
import * as monaco from "monaco-editor";
import { DEFAULT_POLICY } from "../shell/defaultPolicy";

// point the Monaco loader at the locally-bundled monaco instead of a CDN — the
// Electron app runs offline and must not fetch editor assets over the network.
loader.config({ monaco });

/**
 * The Monaco-based policy editor view. Wiring the Langium language client
 * (syntax highlighting + LSP diagnostics) lands in a later slice; this slice
 * only mounts the editor with the default policy loaded.
 */
export function EditorView(): React.JSX.Element {
    return (
        <div className="editor-view" data-testid="editor-view">
            <Editor
                height="100%"
                defaultLanguage="plaintext"
                defaultValue={DEFAULT_POLICY}
                theme="vs-dark"
                options={{
                    minimap: { enabled: false },
                    fontSize: 14,
                    readOnly: false,
                }}
            />
        </div>
    );
}
