# wpl-harness-server

The AI harness for the warehouse robotics sim: a NodeJS WebSocket
server that runs the simulation, scripted AI improvement workflow, and the AI tools.
Exposes a local WebSocket server speaking a small, fixed JSON-RPC-like protocol.

Both app clients (the web front-end and the Electron renderer) reach it
exclusively over this WebSocket via the shared [`wpl-harness-client`](../harness-client) package.

## What it does

- **Runs the simulation.** A deterministic, quantized-grid tick engine: robots fulfill orders, put away inbound
  stock, and manage a scarce battery/charger economy on a fixed grid. Given a
  seed the run is fully reproducible.
- **Runs live WPL policies.** Robot behavior is driven by a compiled
  [WPL](../language) policy. Parses, links, validates (type-checks), and compiles DSL text. A the tree-walking interpreter executes the compiled strategy on each
  robot per tick. A failed apply leaves the last-good strategy in place.
- **Runs the AI improvement workflow.** On `requestImprovement`, the harness
  runs a fixed six-step workflow (observe, read, plan, apply, wait restart-and-observe). Only the *plan* step calls the model. The app owns the procedure so demo reliability is model-independent. AI tools stay server-internal
  and are never exposed past the server.
- **Streams state and progress.** `subscribe` opens an event stream carrying
  sim `tick` snapshots, workflow phase transitions, log lines, and streamed
  model output.

## The protocol

The RPC surface is relatively simple and stable:

| Method | Purpose |
| --- | --- |
| `startRun` / `stopRun` / `restartRun` / `resetRun` | run control |
| `getState` | fetch a state snapshot |
| `subscribe` | open the server→client event stream |
| `applyPolicy` | compile + install a WPL policy (returns diagnostics on failure) |
| `requestImprovement` / `cancelImprovement` | drive / abort the AI workflow |
| `setScenario` / `setSpeed` / `reseed` | **presenter-only** controls (ADR-0011) |

`setScenario`, `setSpeed`, and `reseed` are the user's UI controls: they
tune the scenario dials (robot/charger counts, battery drain/recharge, order
TTL and count, storage capacity, carry capacity), adjust the tick cadence, and
re-roll the base seed. They are separate verbs from run control and are not exposed to the AI.

## Install

This package is part of the monorepo. From the repository root:

```bash
npm install          # installs all workspace dependencies (Node pinned in .nvmrc)
```

Set your Anthropic API key so the plan step can call the model. Copy the example
env file and fill it in:

```bash
cp .env.example .env
# then edit .env:
#   ANTHROPIC_API_KEY=sk-ant-...
#   HARNESS_PORT=8787        # optional; omit for an OS-assigned ephemeral port
```

`ANTHROPIC_API_KEY` must be present in the environment for the standalone
server to start. The `.env` file is loaded automatically via
[`@dotenvx/dotenvx`](https://dotenvx.com/). We recommend this because it gives you te option to encrypt `.env` files at rest to protect your keys.

## Build

```bash
npm run build         # tsc -> out/
npm run build:clean   # clean, then build
npm run clean         # remove out/ and *.tsbuildinfo
```

You can also build from the repo root with `npm run build` (whole repo) or
`npm run build:core` (the core packages, including this one).

## Test

Regular testing via vitest.

```bash
npm test
```

## Run the server standalone

```bash
npm run build
npm start             
# logs: "Anthropic API key detected in environment"
#       "harness listening on ws://localhost:8787"   (or the ephemeral port)
```

`HARNESS_PORT` pins the port, or you can omit it for an OS-assigned ephemeral port. The process also shuts down cleanly on `SIGINT`/`SIGTERM` (with a 2s force-exit
failsafe to wrap things up).

### Run as the Electron sidecar

The [`wpl-app`](../app) Electron main process forks `bin/harness.js` with
`HARNESS_PORT=0`. In that mode, the entrypoint additionally reports its bound
port back to the parent over the fork IPC channel:

```jsonc
{ "type": "listening", "port": 51234 }
```

In this way, the parent can hand the port to the renderer.
You don't run this mode directly, it's intended to be part of launching the app instead (`npm start` from the repo root).

## Working with the server

The public API is pretty small and easy to work with.
You can set it up programmatically by importing the server entrypoint and the protocol types:

```ts
import { startHarnessServer } from "wpl-harness-server";
import type { HarnessState, HarnessEvent, RpcRequest } from "wpl-harness-server";

const server = await startHarnessServer({ port: 0 });
console.log(`listening on ws://localhost:${server.port}`);
// ... talk to it over WebSocket via wpl-harness-client ...
await server.close();
```

`startHarnessServer` accepts:

- `port`: bind port; `0` (default) asks the OS for an ephemeral port.
- `tickIntervalMs`: pin the tick cadence (tests need a deterministic pace).
- `clientFactory`: inject a scripted `Messages` client so tests can run
  the workflow with no live API key. Server-internal.

Each WebSocket connection gets its own `HarnessSession` (`src/session.ts`), the
transport-free core that holds run state and routes requests via `dispatch`.
Keeping it socket-free makes request routing directly unit-testable.

## Design Decisions

See `docs/adr/` at the repo root for the design decisions this package respects.
