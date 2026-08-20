import { resolve } from "node:path";
import { defineConfig } from "electron-vite";
import react from "@vitejs/plugin-react";
import importMetaUrlPlugin from "@codingame/esbuild-import-meta-url-plugin";

export default defineConfig({
    main: {
        plugins: [importMetaUrlPlugin],
        build: {
            rollupOptions: {
                input: { index: resolve(__dirname, "src/main/index.ts") },
            },
            externalizeDeps: true,
        },
        optimizeDeps: {
            esbuildOptions: {
                plugins: [importMetaUrlPlugin],
            },
        },
    },
    preload: {
        plugins: [importMetaUrlPlugin],
        build: {
            rollupOptions: {
                input: { index: resolve(__dirname, "src/preload/index.ts") },
            },
            externalizeDeps: true,
        },
        optimizeDeps: {
            esbuildOptions: {
                plugins: [importMetaUrlPlugin],
            },
        },
    },
    renderer: {
        root: resolve(__dirname, "src/renderer"),
        resolve: {
            dedupe: ["vscode", "monaco-editor"],
            alias: {
                "monaco-editor": "@codingame/monaco-vscode-editor-api",
            },
        },
        optimizeDeps: {
            esbuildOptions: {
                target: "esnext",
                plugins: [importMetaUrlPlugin],
            },
        },
        worker: { format: "es" },
        build: {
            target: "esnext",
            rollupOptions: {
                input: { index: resolve(__dirname, "src/renderer/index.html") },
            },
        },
        plugins: [importMetaUrlPlugin, react()],
    },
});
