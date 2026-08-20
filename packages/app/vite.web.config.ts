import { resolve } from "node:path";
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import importMetaUrlPlugin from "@codingame/esbuild-import-meta-url-plugin";

// the web entry HTML is named index.web.html to keep it distinct from the
// Electron renderer's index.html.
function serveWebEntry(): Plugin {
    return {
        name: "serve-web-entry",
        configureServer(server) {
            server.middlewares.use((req, _res, next) => {
                if (req.url === "/" || req.url === "/index.html") {
                    req.url = "/index.web.html";
                }
                next();
            });
        },
    };
}

// plain Vite build for the standalone web thin client
export default defineConfig({
    root: resolve(__dirname),
    server: { port: 5178 },
    build: {
        outDir: resolve(__dirname, "out-web"),
        rollupOptions: {
            input: { index: resolve(__dirname, "index.web.html") },
        },
    },
    plugins: [importMetaUrlPlugin, react(), serveWebEntry()],
    optimizeDeps: {
        esbuildOptions: {
            plugins: [importMetaUrlPlugin],
        },
    },
});
