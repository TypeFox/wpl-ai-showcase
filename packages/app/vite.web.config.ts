import { resolve } from "node:path";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// plain Vite build for the standalone web thin client (ADR-0017), separate from
// electron-vite. It serves the same renderer source as the Electron renderer —
// mounting the identical App via web-main.tsx — so the two targets share one
// component tree and one harness client.
export default defineConfig({
    root: resolve(__dirname),
    server: { port: 5178 },
    build: {
        outDir: resolve(__dirname, "out-web"),
        rollupOptions: {
            input: { index: resolve(__dirname, "index.web.html") },
        },
    },
    plugins: [react()],
});
