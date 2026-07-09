import { defineConfig } from "vitest/config";

// the client's pure framing/correlation logic is tested against an injected
// fake socket, so no DOM or real network is required.
export default defineConfig({
    test: {
        environment: "node",
        globals: true,
        include: ["test/**/*.test.ts"],
    },
});
