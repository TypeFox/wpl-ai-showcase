import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

// tests run under jsdom so React components can mount; the language tests run
// pure node code and are unaffected by the DOM environment.
export default defineConfig({
    plugins: [react()],
    test: {
        environment: "jsdom",
        globals: true,
        include: ["test/**/*.test.{ts,tsx}"],
    },
});
