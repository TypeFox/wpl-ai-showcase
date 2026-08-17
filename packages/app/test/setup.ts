import { beforeAll } from "vitest";

// jsdom does not implement Element.prototype.scrollIntoView, so components that
// pin a view to the newest line (e.g. ChatHistory) throw when their effect runs
// under the test DOM. stub it as a no-op so those effects are exercised safely.
beforeAll(() => {
    if (typeof Element.prototype.scrollIntoView !== "function") {
        Element.prototype.scrollIntoView = () => {};
    }
});
