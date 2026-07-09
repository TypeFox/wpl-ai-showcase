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
        build: {
            rollupOptions: {
                input: { index: resolve(__dirname, "src/renderer/index.html") },
            },
        },
        plugins: [react()],
    },
});
