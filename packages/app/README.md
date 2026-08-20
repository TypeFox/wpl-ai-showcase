# Application package

The desktop and web front-end for the warehouse robotics sim
It's a thin client over the harness itself.
To be specific, the UI here holds no AI/sim logic directly.
It instead leverages the [`wpl-harness-server`](../harness-server) over a WebSocket connection via the shared [`wpl-harness-client`](../harness-client) package.

Two targets are built from this package against the same UI renderer:

- **Electron**: the main process spawns the harness as a localhost sidecar and
  hands its port to the renderer, which connects over `ws://localhost:PORT`. Built
  by [electron-vite](./electron.vite.config.ts) (main + preload + renderer).
- **Web**: a plain browser build that mounts the same `App` and connects to a
  configured harness URL (`VITE_HARNESS_URL`, defaulting to
  `ws://localhost:8787`). Built by [vite.web.config.ts](./vite.web.config.ts).

The UI itself is a 2-pane app with a resizable left
AI/control panel and a right tabbed pane.
On the right pane, it can be toggled between showing the 3D sim or the Monaco
policy editor, with a metrics overlay pinned over the sim only.
The right pane auto-switches to follow the AI's workflow phase.

## Instructions

```bash
npm run dev        # launch the Electron app (forks the harness sidecar)
npm run dev:web    # serve the web target (expects a harness on ws://localhost:8787)
npm run build      # typecheck + electron-vite build (all three processes)
npm run build:web  # build the web target
npm test           # vitest (jsdom)
```

`dev` and `build` first run `sync:ls-worker`, which builds `ls-worker` and copies
the bundle into `src/renderer/src/editor/generated/` so the Monaco editor gets the
full WPL language server in-browser.

For the web target, start the harness first (see the
[`wpl-harness-server`](../harness-server) README), then run `npm run dev:web`.

If you're starting the harness separately, be sure that your anthropic api key is accessible by the server instance as well! It'll report if it can't find one.
