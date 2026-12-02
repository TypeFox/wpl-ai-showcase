# Warehouse Robotics Simulation

A showcase of an AI agent that reads live telemetry from a warehouse simulation and edits a Langium DSL to change how a fleet of robots behaves.
The robots follow the Warehouse Policy Language (WPL), a set of guarded rules every robot applies.
The app runs as an Electron or web app, both connected over WebSocket to a server that runs the simulation and the AI harness.
The simulation is rendered in 3D with WebGPU, as shown below.

![Standard simulation running with 8 robots, receiving and delivering orders per the default WPL program. On the left, an ongoing AI request to improve the DSL can be seen.](wpl-cap.gif)

## App Overview

The app is split into two halves:

- **Left: the AI workflow & control panel.** You ask for something in plain
  language (e.g. _"orders are expiring — improve delivery"_). The AI collects data from the running system, reasons about it, and rewrites the policy.
- **Right: simulation + editor**. This area can show either the **3D warehouse simulation** or the **Monaco policy editor**, with a metrics + diagnostics overlay. The pane allows the user to switch between the simulation or the editor as needed. When the underlying AI wants to make changes to the simulation, the interface is locked and switched as needed.

The overall aspect here is that a harnessed AI is made capable in WPL's syntax and semantics, with respect to a running simulation.
We provide tools so that the model, through the harness, can observe simulation state to not just guess whether changes match a user's expected request, but to actually verify them. What's quite nice is that the whole system can be reasoned in terms of the simulation performance, which makes it generally understandable to those who are unfamiliar with the domain as well.

## How It Works

### The Policy DSL (WPL)

An overall rule language that governs all robots.
Each robot evaluates the rule set every tick to decide its own next action.
Actions are then decided by each robot evaluating those rules, in the context of its environment, independently of other robots.

Rules are checked in order and the first matching guard wins.
Here's an example WPL program with 3 rules: one for low battery, one for claiming orders, and a default:

```python
rule "seek charger when low" when currentCharge() < 0.3 {
    if (reserveCharger()) {
        charge()
    } else {
        yield
    }
}

rule "claim order" when !hasOrder() and pendingOrderCount() > 0 {
    match getStockedOrder() {
        none => { yield }
        value(o: Order) => { claimOrder(o) }
    }
}

default {
    park()
}
```

The policy is ultimately compiled to a strategy artifact that the simulation reads.

### The Simulation

A deterministic, tick-based warehouse on a quantized grid (32×32), with the
visual layer interpolating between tick states for a visually smooth animation (although the underlying simulation is discrete).
Overall the simulation has:

- A number of robots are present (8 by default), driven by sequential atomic ticks to avoid races. This makes for fully reproducible results given a fixed input stream.
- Input items gradually arrive to be stored and delivered in storage containers on the grid
- Orders to be fulfilled come in with a TTL
- Robots are given batteries with a constant drain and limited number of chargers
- Robots can run out of power and die on the grid, creating obstacles
- Metrics for performance via orders/service, average battery health, throughput/flow balance, and motion/congestion.
- Seeded input generator, where a pinned seed makes the policy change the only variable for before/after comparison

### The AI Loop

A conversational trigger drives a workflow to improve the WPL program. This follows the following steps:

1. Observe sim state
2. Read current policy
3. Plan and write up a WPL policy
4. Apply the change
5. Restart & observe

The app itself drives this procedure, but the agent is free to reason and work within the *plan* step. It can use tools and take several turns while building up a WPL program to fulfill the given request.

Overall, the loop has the following features:

- Calls the Claude API directly through a purpose-built agent loop (ADR-0012)
- Small, sim-specific tool surface: `getTelemetrySummary`, `queryTelemetry`,
  `readPolicy`, `writePolicy`, `getDiagnostics`, `applyAndRestart`,
  `getDocumentation`.
- A bounded self-correction loop. This gives the agent a fixed number of turns to correct for diagnostics and other issues, before returning a policy (or failing to do so)

## Tech Stack

- **Electron** desktop app plus a **web** target sharing the same renderer and harness client
- **React** + **TypeScript**, organized as an npm workspaces monorepo
- **Monaco** editor with **Langium** language server
- **WebGPU** 3D renderer, fixed isometric/overhead camera
- **Node-only harness** (sim + AI loop) behind a **WebSocket/JSON-RPC** connection, forked as a sidecar by the Electron main process on start

## Getting Started

Requires Node.js (see [`.nvmrc`](./.nvmrc)) for the current pinned version.

```bash
npm install               # install all workspace dependencies
npm run build             # generate the Langium parser, tsc -b, then bundle the extension
npm run build:core        # build only the core packages (language, cli, extension, harness)
npm run build:app         # build only wpl-app
npm run lint              # oxlint across the whole repo
npm run format            # biome format check
npm run format:fix        # biome format, applied in place
npm run knip              # dead code and unused dependency check
npm test                  # run the vitest suites across workspaces
npm start                 # launch the Electron app (alias for npm run dev -w wpl-app)
npm run dev:web -w wpl-app  # launch the web target via Vite
```

`npm start` opens the two-pane shell: the left AI/control panel and
the right tabbed surface toggling between the 3D simulation (a WebGPU canvas)
and the Monaco policy editor.

The AI workflow calls the Anthropic API, so set `ANTHROPIC_API_KEY` before triggering an AI request (the harness also loads a `.env` via dotenvx).

Linting is done with [Oxlint](https://oxc.rs/docs/guide/usage/linter), which is run in a single pass from root with `npm run lint`.

Formatting is done with [BiomeJS](https://biomejs.dev/) via `npm run format`, and formatting issues can be auto-fixed with `npm run format:fix`.

## Project Layout

Everything is laid out as npm workspaces in a monorepo, with each package focused on a piece of the stack.

| Path                          | What it is                                                        |
| ----------------------------- | ---------------------------------------------------------------- |
| `packages/language/`          | `wpl-language`: the Langium policy DSL (grammar, services, generated parser) |
| `packages/harness-server/`    | `wpl-harness-server`: Node-only sim + AI loop + tools; WS/JSON-RPC server + sidecar bin |
| `packages/harness-client/`    | `wpl-harness-client`: shared DOM WebSocket client for both targets |
| `packages/app/`               | `wpl-app`: the React app (Electron main/preload/renderer + web target) |
| `packages/ls-worker/`         | `ls-worker`: WPL language server bundled as a standalone worker for the in-browser Monaco editor |
| `packages/cli/`               | `wpl-cli`: command-line entry to the DSL toolchain              |
| `packages/extension/`         | `wpl-language-extension`: the VS Code extension (displayName: `warehouse-policy-language`) |
| `docs/`                       | Technical docs: `adr/` holds the decision records, `DEVLOG-OVERVIEW.md` is a devlog write-up, `RFP.md` is the original request for proposal |

## How This Was Built

**[docs/DEVLOG-OVERVIEW](./docs/DEVLOG-OVERVIEW.md)** documents the *techniques* behind this project. It goes over how a customer request turns into a design, how that was decomposed and executed on.

## Architecture Decision Records

Decisions that constrain application design are deliberately recorded in
**[docs/adr/](./docs/adr/index.md)**. Please refer to these when modifying an
existing constraint, or proposing a new one. When possible, point an agent to
the relevant ADR before it changes anything that ADR covers.
