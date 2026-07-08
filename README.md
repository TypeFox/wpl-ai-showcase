# Warehouse Robotics Simulation

A showcase for **domain-specific AI**: an AI agent that reasons in
warehouse-operations terms, reads live simulation telemetry, and edits a
human-readable policy DSL to change how a fleet of robots behaves — with every
edit gated by a real language server, and the results visible in a 3D
simulation.

> **Status:** foundation laid. The end-to-end app scaffold is in place
> (Electron + React + Vite + TypeScript + Monaco + WebGPU + Langium); the sim,
> DSL, and AI loop are being filled in slice by slice against the design of
> record (see [`IMPL-PART-2-RESOLVED.md`](./IMPL-PART-2-RESOLVED.md)).

## The Idea

The app is split into two halves:

- **Left — the AI workflow & control panel.** You ask for something in plain
  language (e.g. _"orders are expiring — improve delivery"_). The AI observes
  the running system, reasons about it, and rewrites the policy.
- **Right — a tabbed surface** showing either the **3D warehouse simulation** or
  the **Monaco policy editor**, with a metrics + diagnostics overlay. The pane
  auto-switches to follow AI activity: to the editor when the policy changes
  (watch the edit land), back to the sim when it runs (watch the effect).

The star of the demo is the AI grasping **syntax + semantics in connection to a
running system** — not a generic optimizer behind a costume. Because the policy
is a legible DSL, a non-expert can *see* the AI doing something both specialized
and correct.

## How It Works

### The Policy DSL

A per-robot rule language. Each robot evaluates the rule set every tick to
decide its own next action; order assignment emerges from robots competing via
their rules rather than a central dispatcher.

- `when <guard>` + `if/else` + `let` bindings + boolean/comparison expressions +
  typed function/action calls + `match`.
- No loops, no user-defined functions, no user-defined types — iteration lives
  at the scheduler level.
- A hand-rolled type system with `Maybe<Target>` / `Maybe<Item>` option types,
  where `match` is the **sole** eliminator. "Did the AI handle the no-charger
  case?" is answerable by eye (is there a `none` arm?), and ill-typed edits fail
  loudly via **LSP diagnostics**.

```
rule survive:
  when battery < 20%
  then match nearestFreeCharger() {
    none:      { wait() }
    value(c):  { goTo(c); charge() }
  }

rule fulfill-urgent:
  when idle and pendingOrderCount() > 0
  then claim(nearestExpiringOrder())

default: goTo(dock)
```

The policy compiles (via Langium) to a strategy artifact the sim tick-loop
reads, decoupling the simulation from grammar changes.

### The Simulation

A deterministic, tick-based warehouse on a quantized grid (~256×256), with the
visual layer interpolating between tick states for smooth motion.

- **8 robots**, sequential atomic ticks — no claim races, fully reproducible
  given a fixed input stream.
- **Two competing flows:** *put-away* (colored items arrive at input channels →
  stored) and *fulfillment* (orders arrive with a TTL → located, picked, and
  delivered before expiry).
- **Engineered pressures** so no single policy wins everywhere: battery drain +
  scarce chargers (3 < 8 robots), order TTLs, congestion from impassable robots,
  storage placement.
- **Four metric groups** (no single gameable headline score): orders/service,
  battery health, throughput/flow balance, motion/congestion.
- **Seeded input generator** — a pinned seed makes the policy change the only
  variable for honest before/after comparison; a user-only reseed button lets a
  presenter manufacture fresh conditions.

### The AI Loop

A conversational trigger drives a fixed, scripted workflow (not open-ended
autonomy): **observe → read policy → plan → apply → wait → restart & observe.**
The app owns the procedure; the agent owns the reasoning in the *plan* step, so
reliability is model-independent.

- Purpose-built agent loop calling the Claude API directly.
- Small, sim-specific tool surface: `getTelemetrySummary`, `queryTelemetry`,
  `readPolicy`, `writePolicy`, `getDiagnostics`, `applyAndRestart`,
  `getDocumentation`.
- A bounded self-correction sub-loop: propose policy → real LSP diagnostics →
  fix → apply. The audience watches the AI write a policy, get a specific type
  error, and correct itself.

## Tech Stack

- **Electron** desktop app (so the AI runs without burning browser tokens)
- **React** + **TypeScript**
- **Monaco** editor with **Langium** language server
- **WebGPU** 3D renderer, fixed isometric/overhead camera

## Getting Started

Requires Node.js (see [`.nvmrc`](./.nvmrc)).

```bash
npm install        # install dependencies
npm run dev        # launch the Electron app (two-pane shell)
npm run build      # generate the DSL parser, typecheck, and bundle all processes
npm test           # run the vitest suite
npm run lint       # run eslint
```

`npm run dev` opens the two-pane shell: the left AI/control panel and the right
tabbed surface toggling between the 3D simulation (a WebGPU canvas) and the
Monaco policy editor. The sim, DSL semantics, and AI loop are placeholders at
this stage — the scaffold establishes the seams every later slice plugs into.

## Project Layout

| Path                       | What it is                                                   |
| -------------------------- | ------------------------------------------------------------ |
| `src/main/`                | Electron main process (window creation, app lifecycle)       |
| `src/preload/`             | Preload bridge exposing a minimal API to the renderer        |
| `src/renderer/`            | React renderer — the two-pane shell, components, shell logic |
| `src/language/`            | Langium policy DSL — grammar, services, generated parser     |
| `electron.vite.config.ts`  | electron-vite config wiring the main/preload/renderer builds |
| `langium-config.json`      | Langium generator config (grammar → parser/AST)              |
| `test/`                    | vitest suite (shell, tab logic, DSL toolchain)               |
| `docs/`                    | Technical docs; `docs/adr/` holds the decision records       |
| `IMPL-PART-2-RESOLVED.md`  | **Design of record** — the resolved Slot 2 design            |
| `IMPL-PART-2.md`           | Original rough dictation (superseded, kept for ref)          |
| `CLAUDE.md`                | Instructions for AI coding agents on this project            |

## Development

This project tracks work with **[beads](https://github.com/gastownhall/beads)**
(`bd`) rather than markdown TODO lists. Run `bd ready` to find available work
and `bd prime` for the full workflow reference. See `CLAUDE.md` for the agent
conventions.

## Application Design Records

Decisions that constrain application design are deliberately recorded in **docs/adr** for all records.
Please refer to these when modifying an existing constraint, or proposing a new one.
When possible, point an agent to 
