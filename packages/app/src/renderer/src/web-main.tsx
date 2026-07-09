import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import "./styles.css";

// web bootstrap for the standalone browser thin client (ADR-0017). It mounts
// the IDENTICAL App as the Electron renderer's main.tsx; there is no
// `window.api` here, so the harness URL resolver falls back to the web default
// (or VITE_HARNESS_URL). This is the only difference between the two targets.
const container = document.getElementById("root");
if (!container) {
    throw new Error("root container missing in index.web.html");
}
createRoot(container).render(
    <StrictMode>
        <App />
    </StrictMode>,
);
