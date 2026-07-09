import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import "./styles.css";

// mount the React app into the renderer document.
const container = document.getElementById("root");
if (!container) {
    throw new Error("root container missing in index.html");
}
createRoot(container).render(
    <StrictMode>
        <App />
    </StrictMode>,
);
