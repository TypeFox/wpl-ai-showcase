/// <reference types="vite/client" />

// types for the renderer's Vite-injected env vars (import.meta.env.*).
interface ImportMetaEnv {
    /** Optional override for the harness WebSocket URL on the web target. */
    readonly VITE_HARNESS_URL?: string;
}

interface ImportMeta {
    readonly env: ImportMetaEnv;
}
