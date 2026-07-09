# The harness client package

The **shared WebSocket client** for the harness seam (see
[ADR-0017](../../docs/adr/0017-harness-behind-ws-rpc-seam-thin-clients.md)). This
exact module is imported **identically** by both thin clients — the standalone
web front-end and the Electron renderer. The only per-target difference is the
URL passed to `createHarnessClient`; there is no per-platform IPC layer, and the
renderer has **no** `window.electron.harness.*` shortcut, ever.

The client talks to the [`wpl-harness-server`](../harness-server) server over a browser-native
`WebSocket`. It imports the protocol contract from that package **type-only** (via
`wpl-harness-server/protocol`), plus the pure `encode`/`decode` helpers, so no node code
or the `ws` dependency ever leaks into the browser bundle. This is the one place
in the harness family that touches the DOM (the `WebSocket` global), which is why
its compiler config enables the `DOM` lib while the server package stays DOM-free.

## What's in the folder?

- [package.json](./package.json) - The manifest. Depends on `wpl-harness-server` for the
  protocol contract (types only).
- [tsconfig.src.json](./tsconfig.src.json) - The emitting compiler config. Unlike
  the [base config](../../tsconfig.json) it enables the `DOM` lib so the native
  `WebSocket` global is typed; it references `wpl-harness-server` for build ordering.
- [tsconfig.test.json](./tsconfig.test.json) - Compiler config for the unit tests.
- [tsconfig.json](./tsconfig.json) - Config required for proper VSCode behavior.
- [src/index.ts](src/index.ts) - `createHarnessClient(url)`: opens the socket,
  exposes the coarse control verbs (`startRun`/`stopRun`/`getState`), a
  `subscribe` event stream, connection-status changes, and `close`. Requests are
  correlated to responses by id. The socket is injectable so the framing and
  correlation logic is unit-testable without a real network.
- [test/client.test.ts](test/client.test.ts) - Framing, id-correlation, error
  propagation, and event delivery, driven against a controllable fake socket.

## Instructions

Build with `npm run build` and test with `npm test`.

Typical usage from a thin client:

```ts
import { createHarnessClient } from "wpl-harness-client";

const client = createHarnessClient("ws://localhost:8787", {
  onStatusChange: (status) => console.log(status),
});
client.subscribe((event) => console.log("tick", event.state));
await client.startRun();
```
