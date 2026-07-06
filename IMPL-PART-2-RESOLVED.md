# IMPL Part 2 — Resolved Design: Warehouse Robotics Simulation (Slot 2)

_Resolved via grilling session on 2026-07-06. Supersedes the rough dictation in
`IMPL-PART-2.md` (kept untouched). This is the design of record for Slot 2._

---

## 0. The Hero (what this app exists to prove)

The star is **the AI reasoning in warehouse-operations terms, back-feeding
simulation telemetry into policy edits** — proving it grasps **syntax +
semantics in connection to a running system**.

- The policy DSL must be an expressive **control surface** — NOT a set of
  config dials (a "glorified button pusher"). Expressiveness is the _means_;
  the AI's in-domain reasoning is the _end_.
- **Verifiable-legible correctness** is the bar: a non-expert must be able to
  _see_ the AI doing something both specialized and correct. The DSL's
  human-readability is the defense against the "generic optimizer in a costume"
  accusation.
- **Slot 1 (Langium Studio) is NOT in play here.** Slot 2 is a standalone app.
  The _pattern_ rhymes (app-owns-workflow / agent-owns-reasoning), but the
  implementation is entirely separate. The only _possible_ future share is the
  workflow-activity **visual** component — speculative, deferred.

---

## 1. The Policy DSL (the domain language)

### Paradigm — per-robot rule language (hybrid, not declarative config)

- **Single scope: per-robot rules.** Each robot evaluates the rule set each tick
  to decide **its own** next action. There is **no programmable
  dispatch/system tier** (deliberately cut — a 2-tier policy is technically
  correct but more complexity than the demo warrants).
- **Order assignment emerges** from robots competing via their rules (an idle
  robot queries and claims work), not from a central dispatcher.
- **Global state is read-only, query-able ambient info** — pending orders,
  chargers, item locations — exposed as built-in query functions. Plus a
  **non-programmable global policy** config layer (fixed knobs, not rules).

### Rule body — a bounded mini-language

- `when <guard>` + `if/else` + `let` bindings + boolean/comparison expressions
  (`and`/`or`/`not`) + typed function/action calls + `match`.
- **No loops** (iteration lives at the scheduler level, which runs _over_
  robots — a robot decides one action per tick). **No user-defined
  functions. No user-defined types.**
- **Mandatory per-robot `default` action** so the sim never deadlocks.

### Type system — hand-rolled (NOT Typir)

Typir is too heavy for a lattice this small; the checker is written by hand over
the Langium AST and **surfaces through the language server as LSP diagnostics**.

- **Base types:** `Boolean`, `Target` (a position-like thing: location /
  charger / dock), `Item` (carries a color).
- **Closed built-in option types:** `Maybe<Target>` and `Maybe<Item>` —
  monomorphic. **No general `Maybe<T>`, no nesting (`Maybe<Maybe<T>>`), no user
  types.** New fallible shapes get added explicitly by name if they ever come up.
- Fallible query functions return `Maybe<...>`.
- **`match` is the SOLE eliminator** of a `Maybe`:

  ```
  match tgt {
    none:      { ... }        // statements; block-scoped with { }
    value(t):  { goTo(t) }    // t : Target, bound and scoped to this arm only
  }
  ```

  (Exact binding spelling — `value(t)` vs `some t` vs implicit — is a grammar
  detail; the shape is fixed.)

- Because `match` is the only way to extract a `T`, "used a `Maybe` without
  handling `none`" is a **plain type error** (a `Maybe<T>` flowing into a
  `T`-expecting position) — no flow-narrowing engine needed. The checker only
  verifies: (1) both arms present, (2) the `value` arm binding is typed `T` and
  scoped to its arm, (3) `Maybe<T>` never flows into a `T` position.
- `let` carries type annotations: `let x: Target := nearestFreeCharger()` is a
  **type error** (RHS is `Maybe<Target>`); the author must `match`.

**Why this matters for the hero:** "did the AI handle the no-charger case?" is
answerable _by eye_ (is there a `none` arm or not?), and an ill-typed AI edit
fails loudly and specifically. This is the real-toolchain gating rendered as one
legible language construct.

### Vocabulary (first cut — prune once the sim shows which knobs move numbers)

- **Self fields:** `battery`, `carrying`, `location`, `state` (these can just be constants in the expr part of the language that we can reference statically, and dynamically resole to the correct value
  (idle / moving / charging / carrying).
- **Query functions** (light parameterization only, e.g. `nearestItem(red)`;
  **no `where` clauses / predicate expressions** — constraints are expressed via
  `if`/`match` branches in the body):
  - `nearestCharger()`, `nearestFreeCharger()` → `Maybe<Target>`
  - `nearestExpiringOrder()`, `nearestOrder(color?)`
  - `nearestItem(color)` → `Maybe<Item>`
  - `itemLocation(id)`, `pendingOrderCount()`, `freeChargerCount()`,
    `distanceTo(target)`, `path(target)`
- **Actions** (the robot's next move): `goTo`, `pickUp`, `deliver`, `charge`,
  `wait`, `claim`. (Put-away needs a `store` action too — see §2.)

### Compile target

`policy.dsl → (Langium) → strategy artifact (JSON or similar) → sim tick-loop`.
The sim reads the compiled artifact, so it is decoupled from grammar changes.
Same text-in / artifact-out / real-toolchain shape as Slot 1.

### Representative policy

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

---

## 2. The Simulation

### Grid & tick model

- **Quantized fixed grid (~256×256).** All actions and telemetry are reported at
  tick / cell granularity. The **visual layer interpolates** between tick states
  so motion looks continuous over a discrete model.
- **8 robots, sequential atomic ticks, index order 0→7.** A robot's action
  commits before the next robot evaluates → no parallelism, no claim races
  (if robot 2 claims an order, robot 3 sees it gone). **Index-priority is
  accepted; no fairness rotation.** Fully deterministic given a fixed input
  stream.

### Pathing (impassable robots → dynamic topology)

- Robots are **impassable to each other**; other robots are moving obstacles.
- **Snapshot A\***: on its turn a robot plans against currently-occupied cells,
  then **steps one cell** along the path. One-cell-per-tick keeps collisions
  trivial (only check the next cell) and makes interpolation smooth.
- **Blocked ⇒ wait/replan** (yields legible "queue in the aisle" congestion, not
  gridlock).
- `goTo(target)` is a **high-level action hiding a cached path**. The path is
  auto-invalidated **on block** AND **after X ticks**, where
  **`recomputePathAfterTicks: 0..N`** is a policy knob (a legible
  freshness/cost tradeoff the AI can tune from telemetry).
- _Note for the implementer:_ `goTo` carries hidden per-robot path state across
  ticks. Still deterministic (a function of history), but a robot's action is
  not purely a function of the current tick.

### Two competing flows (both modeled)

- **Put-away (background flow):** colored items arrive at edge **input
  channels**; a robot `pickUp`s and `goTo`s a **storage container** (finite
  capacity) to `store` it. Makes storage _placement_ a live decision.
- **Fulfillment (scored flow):** **orders** arrive with a **TTL**, requesting an
  item of color X; a robot locates a stored item (`nearestItem(red)`),
  `pickUp`s, `goTo`s an **output channel**, `deliver`s. Delivered-before-TTL =
  scored; expired = penalty.
- Both flows contend for the same 8 robots → **put-away-vs-fulfillment priority
  under load** is a primary surface for legible AI reasoning ("deprioritize
  stocking when orders are expiring").

### Engineered pressures (no single fixed policy wins across regimes)

- **Battery:** drains per tick; charging costs tick-time; **3 chargers < 8
  robots** (scarcity is real — charge too eagerly and throughput starves; too
  lazily and robots die mid-route).
- **Order TTL:** expires over ticks.
- **Congestion:** impassable robots make routing matter.
- **Storage placement:** affects trip length.

### Presenter scenario controls (manufacture the challenge)

Order TTL, battery drain rate, recharge rate, #robots, #chargers, #incoming
orders, #storage containers, robot carry capacity. **The presenter dials up
pressure; the AI (not us) solves the resulting scenario.** We build the
pressure-generator, not the solutions.

### Metrics — NO single headline scalar

A rolled-up score is gameable and invites the "generic optimizer" accusation.
Keep **four separate diagnostic groups**, all considered together; each maps
~1:1 onto a DSL concern so AI edits stay targeted and legible:

1. **Orders / service** — fulfilled/min, expired/min, fulfillment rate %,
   avg fulfillment latency.
2. **Battery health** — avg battery %, #charging, #dead/critical, charger
   utilization %, avg charger wait.
3. **Throughput / flow balance** — put-away rate, storage occupancy %, inbound
   backlog.
4. **Motion / congestion** — robot utilization %, blocked-events/min, avg path
   length.

- **Per-color order value** — uniform to start; **tunable later** to create
  prioritization scenarios (makes the color mechanic load-bearing rather than
  cosmetic).

### Input model — seeded generator

- The input stream (order + inbound-item arrivals: timing / color / target) is
  generated from a **seed**.
- **Deterministic mode = pinned seed** → identical workload every restart →
  policy change is the _only_ variable → honest, reproducible before/after.
  This is the demo-grade mode.
- **Randomized mode = re-rolled seed** → tests generalization; report
  averages/variance, not a single delta.
- **User-only "reroll seed" button** (NOT exposed to the AI) — the presenter
  generates fresh conditions on demand, then pins the seed for the controlled
  comparison. The human controls when conditions change; the AI always faces a
  stated constant workload.

---

## 3. The AI Loop (the hero, mechanized)

### Trigger & control structure

- **Conversational trigger, fixed workflow** (NOT open-ended autonomy). A
  request like _"improve order delivery metrics"_ dispatches a concrete scripted
  sequence:
  1. **observe** current order metrics (if the sim is running)
  2. **read** the current policy
  3. **plan** how to improve the policy w.r.t. observed system state
     — _the genuine in-domain reasoning; the ONLY free step_
  4. **apply** the change (gated by the type checker / LSP)
  5. **wait** for the change to apply
  6. **restart** the sim (same seed) & **observe** results
- **The app owns the procedure; the agent owns the reasoning in step 3.** →
  reliability is model-independent.
- **One scripted pass per request; terminates with findings + before/after
  results.** The **user** reads results and guides the next loop (if any) — the
  human is the loop-closer between passes.
- **No auto-retry on metric outcome** (that would drift back toward autonomy and
  be fooled by randomized-mode variance). The _pipeline_ still does its own 2–3
  in-stage autocorrect retries to reach a **valid/compiling** policy
  (mechanical); the improvement workflow does not.

### Plumbing

- **Purpose-built agent loop calling the Claude API directly** — NOT ACP, NOT an
  off-the-shelf SDK. Bonus: the harness itself is a showable artifact (a small,
  legible agent app — on-thesis for a "domain-specific AI" showcase).
- **Tool surface (small, sim-specific):**
  `getTelemetrySummary`, `queryTelemetry(kind, args)`, `readPolicy`,
  `writePolicy`, `getDiagnostics` (queries the Langium **language server** for
  LSP diagnostics), `applyAndRestart`, `getDocumentation`.
- **Model:** latest Claude; **Opus-tier for the plan step** (reasoning quality
  _is_ the demo).

### Observation

- **Summary-on-request** (raw-by-default is too much) + **craftable follow-up
  queries** against a **telemetry history/summary store** the sim maintains.
- **The digest stays strictly factual** — it surfaces symptoms ("4 robots idle
  at chargers while 12 orders/min expire"), **never diagnoses** ("charging
  policy is too conservative"). That diagnostic leap is the domain reasoning
  being sold and must remain the AI's.

### Grounding / context strategy — layered, on-demand

- **Lean baseline system-prompt "primer" every turn:** domain / language /
  syntax / semantics + the running system + vocabulary/terms + a tool overview
  that names `getDocumentation` and what it can retrieve.
- **`getDocumentation`** pulls built-in docs on demand (progressive disclosure —
  avoids piling everything upfront; more requested as needed). Implies a curated
  **doc corpus** as a harness asset (which doubles as "here's how we equipped
  the AI").
- **Known-needs are pushed** (inline the DSL syntax/semantics into the edit step
  since it's certainly needed); **uncertain-needs are pulled**.
- **Default lean:** teach the domain's _structure_ (levers, pressures, how they
  relate) but **withhold prescriptions** (symptom→fix mapping stays the AI's
  live reasoning over actual telemetry). A tunable default, not a hard rule —
  start lean, refine on observed performance.

### Self-correction (the "AI grapples with the language" beat)

Step 3 runs a bounded sub-loop: propose policy → **real LSP diagnostics from the
Langium language server** → fix → up to 2–3 tries → then apply. The audience
watches the AI write a policy, get a specific type error (e.g. "used a
`Maybe<Target>` without `match`"), and self-correct. This is arguably _more_
convincing than the metric improvement — it's the AI visibly reasoning about the
_language_, validated by the _actual_ LS a human dev would see.

---

## 4. Tech / UI Shell

- **Stack:** Electron app (NOT pure web — so the AI runs without burning browser
  tokens, and for consistency with Slot 1) · React · TypeScript · Monaco editor
  · **WebGPU 3D renderer**. All one stack. Performance is **punted
  until it's a real problem**.
- **Renderer — 3D WebGPU, FIRM.** Polish / eye-catch is a deliberate
  client-facing goal ("polished but not fully decked out"). **Fixed
  isometric/overhead camera** — keeps whole-warehouse legibility (no
  occlusion / free-camera fiddling) while getting 3D depth. Smooth
  **interpolation** over the quantized model sells the polish.
- **Layout — two-pane:**
  - **Left:** AI workflow + control panel. The interaction surface; it must make
    clear that interacting here **changes the simulation** (requests trigger
    policy changes).
  - **Right:** a **single tabbed surface** showing **either** the 3D sim **or**
    the Monaco policy editor (one at a time), with a **metrics + diagnostics
    overlay in the top-right corner**.
- **Metrics/diagnostics overlay is tied to the 3D view ONLY** — visible during
  sim runs, gone when the pane toggles to the editor (editor stays clean = just
  the policy). Sim-with-overlay = observe/effect surface; editor = reasoning/edit
  surface. The before/after comparison lives in the sim view.
- **Realtime auto-switching tab:** the right pane follows AI activity — switches
  to the editor when the AI edits the policy (watch the edits land), back to the
  sim when it runs (watch the effect). This auto-sequencing **is** the "reasoned
  edit → visible effect" narration, and it solves information density (attention
  is never split across editor + sim at once).
- **Startup:** default policy loaded + sim **already running** — no cold start;
  the first thing a viewer sees is the thing working.

---

## 5. Canonical Demo Walkthrough (the acceptance-test spine)

Build **toward this**. Definition of done = this beat lands.

1. **Open:** default policy, sim running (deterministic seed), metrics overlay on
   the 3D warehouse — everything roughly fine.
2. **Degrade:** presenter cranks a dial (e.g. spike order rate, or drop chargers
   to 2). Metrics visibly degrade — fulfillment falls, expirations climb, robots
   pile up at chargers.
3. **Ask:** user tells the AI (left panel): _"orders are expiring — improve
   delivery."_
4. **Work (auto-switching the right pane):** observe (sim) → plan (in-domain
   reasoning) → edit (editor view; watch the policy change land — e.g. a
   `charging` threshold tweak + a `match`-guarded rule prioritizing expiring
   orders) → self-correct on any LSP diagnostic → apply + restart (**same seed**)
   → observe (sim; metrics recover).
5. **Report:** terminate with a before/after (e.g. fulfillment 62% → 89%,
   expirations down). Same workload — only the policy changed.

The whole pitch in ~90 seconds: **the AI read a running domain system, reasoned
in warehouse terms, edited a real DSL gated by a real language server, and the
fix demonstrably worked on an identical workload.**

---

## 6. Scope Line

**IN (first PoC):**

- Full language: rules, `if/else`, `let`, `match`/`Maybe`, the function/action
  catalog, hand-rolled type checker surfaced via LSP.
- Sim: both flows, all pressures, scenario dials, four metric groups, seeded
  input, user reseed button.
- AI: the six-step workflow with self-correction, the small tool set +
  `getDocumentation`, the lean primer.
- 3D isometric WebGPU render, two-pane auto-switching UI, deterministic headline
  mode.

**DEFERRED (explicitly out of the first cut):**

- Randomized-mode-as-headline (the seed re-roll exists; the demo leans
  deterministic).
- Approval-gated step-through mode (nice presentation toggle, not load-bearing).
- Per-color order-value _tuning_ scenarios (the mechanic exists uniform).
- Any performance / native-acceleration work (punted until it bites).
- Sharing the workflow-analysis visual with Slot 1 (speculative, later).
- Grammar niceties beyond what the demo policies require (extra queries/actions
  added only as the walkthrough needs them).

**Definition of done = the §5 walkthrough lands.** The failure mode is polishing
breadth while the hero beat doesn't quite land — treat everything off the
walkthrough's critical path as deferrable.
