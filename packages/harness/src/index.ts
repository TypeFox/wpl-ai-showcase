// public barrel for the harness package. Consumers get the server entrypoint
// and the protocol types; the AI tool surface (ADR-0012) stays server-internal
// and is intentionally NOT exported here.
export { startHarnessServer } from "./server.js";
export type { HarnessServerOptions, RunningHarnessServer } from "./server.js";
export type * from "./protocol.js";
