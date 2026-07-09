# The application package

The desktop and web front-end for the warehouse robotics sim. It is a
**thin client** over the harness seam
([ADR-0017](../../docs/adr/0017-harness-behind-ws-rpc-seam-thin-clients.md)): the
UI holds no AI/sim logic of its own, reaching the [`wpl-harness`](../harness)
server exclusively over a WebSocket via the shared
[`wpl-harness-client`](../harness-client) package.

Two targets ship from this one package against the identical renderer source:

- **Electron** — the main process spawns the harness as a localhost sidecar and
  hands its port to the renderer, which connects over `ws://localhost:PORT`. Built
  by [electron-vite](./electron.vite.config.ts) (main + preload + renderer).
- **Web** — a plain browser build that mounts the same `App` and connects to a
  configured harness URL. Built by [vite.web.config.ts](./vite.web.config.ts).

The UI itself is the two-pane shell of
[ADR-0016](../../docs/adr/0016-two-pane-auto-switching-ui.md): a left AI/control
panel and a right tabbed surface showing the 3D sim **or** the Monaco policy
editor, one at a time, with a metrics overlay pinned over the sim only.

## What's in the folder?

- [package.json](./package.json) - The manifest. Depends on `wpl-harness-server` and
  `wpl-harness-client`, React, and Monaco.
- [tsconfig.json](./tsconfig.json) - The browser-target compiler config (DOM lib,
  `react-jsx`) extending the [base config](../../tsconfig.json).
- [electron.vite.config.ts](./electron.vite.config.ts) - Drives the three Electron
  builds (main, preload, renderer).
- [vite.web.config.ts](./vite.web.config.ts) - Plain Vite build for the standalone
  web target, serving the same renderer source.
- [vitest.config.ts](./vitest.config.ts) - Test config (jsdom for React).

### Main / preload (Electron)

- [src/main/index.ts](src/main/index.ts) - Creates the window, forks the harness
  sidecar, and hands its port to the renderer as a launch argument.
- [src/preload/index.ts](src/preload/index.ts) - Context-isolated bridge exposing a
  minimal `window.api` (process versions and the harness port — static config, not
  a channel to the harness).

### Renderer (shared by both targets)

- [src/renderer/index.html](src/renderer/index.html) /
  [index.web.html](./index.web.html) - The Electron and web HTML entries. Both set
  a CSP that allows `ws://localhost` connections.
- [src/renderer/src/main.tsx](src/renderer/src/main.tsx) /
  [web-main.tsx](src/renderer/src/web-main.tsx) - The Electron and web bootstraps;
  both mount the identical `App`.
- [src/renderer/src/App.tsx](src/renderer/src/App.tsx) - The two-pane shell.
- [src/renderer/src/shell/](src/renderer/src/shell) - Pure, testable UI logic: the
  tab state machine ([tabState.ts](src/renderer/src/shell/tabState.ts)) and the
  default policy text.
- [src/renderer/src/components/](src/renderer/src/components) - The view
  components: `LeftPanel`, `TabbedSurface`, `SimView` (WebGPU), `EditorView`
  (Monaco), `MetricsOverlay`, and `ConnectionStatus` (the live harness-connection
  confirmation).
- [src/renderer/src/harness/](src/renderer/src/harness) - The bridge to the seam:
  `resolveHarnessUrl` (picks the Electron sidecar port or the web default) and
  `useHarnessConnection` (opens the shared client and tracks connection status).
- [src/renderer/src/vite-env.d.ts](src/renderer/src/vite-env.d.ts) - Types for the
  Vite-injected env vars (e.g. `VITE_HARNESS_URL`).

### Tests

- [test/tabState.test.ts](test/tabState.test.ts) - The tab state machine (no DOM).
- [test/shell.test.tsx](test/shell.test.tsx) - Shell composition and tab switching.
- [test/resolveHarnessUrl.test.ts](test/resolveHarnessUrl.test.ts) - Harness URL
  resolution across targets.
- [test/connectionStatus.test.tsx](test/connectionStatus.test.tsx) - The
  connection-status confirmation renders and updates.

## Instructions

```bash
npm run dev        # launch the Electron app (forks the harness sidecar)
npm run dev:web    # serve the web target (expects a harness on ws://localhost:8787)
npm run build      # typecheck + electron-vite build (all three processes)
npm run build:web  # build the web target
npm test           # vitest (jsdom)
```

Linting is a single repo-wide oxlint pass — run `npm run lint` from the repo root
(ADR-0018), not per package.

For the web target, start the harness first (see the
[`wpl-harness-server`](../harness) README), then run `npm run dev:web`.
