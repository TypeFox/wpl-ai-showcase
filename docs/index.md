# Documentation

Technical documentation for the Warehouse Robotics Sim (Slot 2).

- **Design of record:** [`../IMPL-PART-2-RESOLVED.md`](../IMPL-PART-2-RESOLVED.md)
  — the resolved Slot 2 design. Build toward the canonical demo walkthrough in §5.
- **Architecture Decision Records:** [`adr/index.md`](adr/index.md) — the
  decisions that constrain the design. Check these before changing anything they
  cover.

## Project structure

The project is an **npm workspaces monorepo**: a single TypeScript stack split
into focused packages under `packages/`. The harness (sim + AI loop) runs
Node-only and sits behind a WebSocket/JSON-RPC seam so the same client code
serves both the Electron and web targets (ADR-0017).

```
packages/
  language/          wpl-language — the Langium policy DSL (WPL) toolchain
    src/
      wpl.langium        grammar
      wpl-module.ts      assembles the Langium services
      wpl-validator.ts   custom validation
      generated/         parser/AST emitted by `langium generate` (committed)
    syntaxes/            generated TextMate grammar
  harness-server/    wpl-harness-server — Node-only sim + AI loop + tools
    src/
      protocol.ts        WS/JSON-RPC message types (the wire contract)
      server.ts          the WebSocket server (uses 'ws')
      session.ts         per-run session state
      index.ts / cli.ts  library + CLI entry
    bin/harness.js       sidecar entry point forked by the Electron main process
  harness-client/    wpl-harness-client — shared DOM WebSocket client
    src/index.ts         imported identically by Electron renderer + web target
  app/               wpl-app — the React app (Electron + web targets)
    src/
      main/              Electron main process (forks the harness sidecar)
      preload/           context-isolated bridge to the renderer
      renderer/src/
        main.tsx / web-main.tsx   Electron + web entry points
        App.tsx                   two-pane shell (ADR-0016)
        shell/                    pure, testable UI state (tab machine)
        components/               LeftPanel, TabbedSurface, SimView, EditorView…
        harness/                  renderer-side harness wiring
    electron.vite.config.ts       main/preload/renderer builds (Electron)
    vite.web.config.ts            the web target build
  cli/               wpl-cli — command-line entry to the DSL toolchain
  extension/         vscode-warehouse-policy-language — VS Code extension
```

## The harness seam (ADR-0017)

The sim, the scripted AI workflow, and the 7 AI tools (ADR-0012) all live in
`wpl-harness-server` and stay **server-internal** — they never cross the wire.
The client sees only coarse verbs (`startRun`/`stopRun`/`getState`/`subscribe`)
over WS/JSON-RPC.

- In **Electron**, the main process forks `wpl-harness-server/bin/harness.js` as
  a sidecar on an ephemeral port and passes that port to the renderer via the
  preload bridge.
- In the **web** target, the client connects to a standalone harness server
  (`VITE_HARNESS_URL`, default `ws://localhost:8787`).

Either way the renderer imports `wpl-harness-client` and talks WS only — it has
no direct access to server internals.

## The shell (this scaffold)

The scaffold establishes the end-to-end shape without full sim/DSL/AI logic:

- **Left pane** — the AI workflow + control panel (placeholder).
- **Right pane** — a single tabbed surface showing the 3D WebGPU sim **or** the
  Monaco policy editor, one at a time. The metrics + diagnostics overlay is
  pinned over the sim view only (see ADR-0010, ADR-0016).

The tab state is a pure module in `renderer/src/shell/` so it can be unit-tested
without a DOM. Automatic tab-switching that follows AI activity (ADR-0016) lands
with the agent loop; for now the tab is user-driven.

## Tooling

Linting is **oxlint** (ADR-0018): a single root pass via `npm run lint`,
configured by `.oxlintrc.json` at the repo root, with build output and generated
Langium code excluded. ESLint and its plugins have been removed.

Formatting is **Biome** (ADR-0019): `npm run format` checks and `npm run
format:fix` applies formatting, configured by `biome.json` at the repo root with
the same build-output and generated-code paths excluded. Biome uses 4-space
indentation and runs as a formatter only — its linter and assist actions are
disabled so oxlint stays the sole linter.
