import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import importMetaUrlPlugin from "@codingame/esbuild-import-meta-url-plugin";

// tests run under jsdom so React components can mount
// language tests run pure node code and are unaffected by the DOM environment.
export default defineConfig({
    plugins: [importMetaUrlPlugin, react()],
    test: {
        environment: "jsdom",
        globals: true,
        setupFiles: ["test/setup.ts"],
        include: ["test/**/*.test.{ts,tsx}"],
    },
    optimizeDeps: {
        esbuildOptions: {
            plugins: [importMetaUrlPlugin],
        },
    },
});
