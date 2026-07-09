# The harness server package

The AI harness core behind a WebSocket/JSON-RPC seam (see
[ADR-0017](../../docs/adr/0017-harness-behind-ws-rpc-seam-thin-clients.md)). This
package is **node-only**: it depends on nothing from Electron, `preload`, or the
DOM. Its **only** public interface is a local WebSocket server speaking a small,
fixed JSON-RPC-like protocol. Both thin clients — the web front-end and the
Electron renderer — reach it exclusively over that socket via the shared
[`wpl-harness-client`](../harness-client) package.

The RPC surface is deliberately **coarse and stable**: session/control verbs
(`startRun`, `stopRun`, `getState`) plus a `subscribe`/event stream. It is **not**
a remoting of the seven ADR-0012 AI tools — those stay server-internal inside the
harness loop and never cross the wire.

## What's in the folder?

- [package.json](./package.json) - The manifest. Exports `.` (the barrel),
  `./protocol` (the wire contract), and `./bin/harness.js` (the standalone
  entrypoint). Depends on `ws`.
- [tsconfig.src.json](./tsconfig.src.json) - The emitting compiler config
  extending the [base config](../../tsconfig.json).
- [tsconfig.test.json](./tsconfig.test.json) - Compiler config for the unit tests.
- [tsconfig.json](./tsconfig.json) - Config required for proper VSCode behaviour.
- [src/protocol.ts](src/protocol.ts) - The wire protocol: message shapes plus the
  pure `encode`/`decode` helpers. **Zero imports** so it is safe to import from
  both the node server and (type-only) the browser client.
- [src/session.ts](src/session.ts) - The transport-free core: the stub run state
  and `dispatch`, which routes a parsed request to a response. Kept free of any
  socket dependency so the request routing is directly unit-testable.
- [src/server.ts](src/server.ts) - The `ws` server wrapper (`startHarnessServer`)
  — the harness's only public interface.
- [src/cli.ts](src/cli.ts) + [bin/harness.js](bin/harness.js) - The standalone
  entrypoint. Reports its bound port to a forking parent over the fork IPC channel.
- [src/index.ts](src/index.ts) - The public barrel: `startHarnessServer` and the
  protocol types only.
- [test/protocol.test.ts](test/protocol.test.ts) - Encode/decode round-trips and
  malformed-input handling.
- [test/session.test.ts](test/session.test.ts) - `dispatch` per verb, against the
  in-memory session (no socket).
- [test/server.integration.test.ts](test/server.integration.test.ts) - A real
  round-trip over an ephemeral port, including the subscribe event stream.

## Instructions

Start the server standalone (`HARNESS_PORT` is optional; omit for an
OS-assigned ephemeral port):

```bash
npm run build
HARNESS_PORT=8787 npm start   # → "harness listening on ws://localhost:8787"
```

Run the tests with `npm test`.

When launched as a forked child (the Electron sidecar path), the entrypoint also
reports `{ type: "listening", port }` to its parent over the fork IPC channel, so
the parent can hand the port to the renderer.
