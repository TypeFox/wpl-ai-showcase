import { defineConfig } from "vitest/config";

// the harness is pure node code (no DOM); tests run in the node environment.
export default defineConfig({
    test: {
        environment: "node",
        globals: true,
        include: ["test/**/*.test.ts"],
    },
});
