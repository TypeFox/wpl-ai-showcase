import { resolve } from "node:path";
import { defineConfig, externalizeDepsPlugin } from "electron-vite";
import react from "@vitejs/plugin-react";

// electron-vite drives three separate builds — main process, preload script,
// and the React renderer. externalizeDepsPlugin keeps node/electron deps out of
// the main/preload bundles; the renderer is a normal Vite + React app.
export default defineConfig({
    main: {
        plugins: [externalizeDepsPlugin()],
        build: {
            rollupOptions: {
                input: { index: resolve(__dirname, "src/main/index.ts") },
            },
        },
    },
    preload: {
        plugins: [externalizeDepsPlugin()],
        build: {
            rollupOptions: {
                input: { index: resolve(__dirname, "src/preload/index.ts") },
            },
        },
    },
    renderer: {
        root: resolve(__dirname, "src/renderer"),
        // monaco-languageclient and its @codingame service-override packages
        // import "monaco-editor" internally; that specifier must resolve to the
        // @codingame VS Code editor API build, not the standalone monaco-editor
        // (the two cannot coexist). vscode is a package alias set up by
        // monaco-languageclient (npm:@codingame/monaco-vscode-extension-api).
        resolve: {
            dedupe: ["vscode", "monaco-editor"],
            alias: {
                "monaco-editor": "@codingame/monaco-vscode-editor-api",
            },
        },
        // the @codingame packages ship large ESM chunks and rely on top-level
        // await; keep esbuild's dep-optimizer from choking on them.
        optimizeDeps: {
            esbuildOptions: { target: "esnext" },
        },
        worker: { format: "es" },
        build: {
            target: "esnext",
            rollupOptions: {
                input: { index: resolve(__dirname, "src/renderer/index.html") },
            },
        },
        plugins: [react()],
    },
});
