# nkx Progress Snapshot — Compile + bind: policy drives the sim (ADR-0024)

Beads issue: `warehouse-robotics-sim-nkx` (claimed, in progress).
Implements ADR-0024: AST-shaped JSON strategy artifact, tree-walk interpreter
behind a `RobotContext` seam, fail-safe server-side apply, refactor cut line
deleting only the hardcoded decision.

## Key decisions made this session

- **Zero cross-refs in the IR** (stronger than ADR's "let is inlined"): every
  `Ref` is resolved at compile time. let-`Ref` → inlined expr tree + `LetDecl`
  dropped; `Call.call` → resolved `fn` name string; match-param `Ref` →
  `{ kind: 'param', name }` (string key, resolved against runtime env, the ONLY
  runtime binding). Artifact is fully serializable JSON. **This settles the
  "rediscuss LetDecls" flag — we inline, as ADR-0024 says, just extended to all refs.**
- **Grammar bug found + fixed by user**: `Match` legs used to share one flat
  `stmts` array (unroutable). User fixed grammar to `noneStmts` / `valueStmts`
  and regenerated the AST. Compiler consumes the fix.
- **Interpreter home**: `packages/harness-server/src/interpreter.ts` (server-
  internal per ADR-0017, NOT exported from the barrel). Imports `IrPolicy` from
  `wpl-language`.
- **Control flow (yield/done)**: internal exceptions (`YieldSignal`/`DoneSignal`)
  caught by `runPolicy`.
- **Action granularity**: bundled path-then-act (`deliverTo(t)` internally moves
  toward t and commits on arrival), matching existing builtin signatures.
- **Refactor scope**: minimal cut — keep `Robot` struct, `activity` enum, all
  pathing/arrival primitives; delete only `assignWork` + priority ladder.
- **New builtin added**: `pickupItemForOrder(): Void` (fulfillment's bundled
  pickup, symmetric with `pickupIncomingDelivery()`). Added to `wpl-builtins.ts`.
- **Default policy install**: session compiles + installs the default `.wpl`;
  `GridSim` stays DSL-agnostic (holds a `strategy: IrPolicy | undefined`).
- **Legacy behavior tests**: repoint at the compiled default policy (golden
  regression) — NOT yet done.

## SESSION 2 UPDATE (2026-07-20) — golden regression DONE, charging redesigned

**Status: language 22/22 PASS, harness-server 96/96 PASS.** Item #1 (golden
regression) is complete. Next continuation point is item #2 (wire applyPolicy).

### What changed this session

- **Golden regression helper** — `packages/harness-server/test/helpers/default-sim.ts`:
  `makeDefaultSim(options)` builds a `GridSim` and installs the compiled default
  (memoized `compileDefaultPolicy()`; GridSim stays DSL-agnostic per ADR-0017).
  Repointed the 6 failing behavior tests to it (`fulfillment.test.ts` x2,
  `battery-putaway.test.ts` x3, `telemetry.test.ts` x1). All now assert emergent
  behavior under the compiled default.
- **New builtin `getStockedOrder(): Maybe<Order>`** — declared in
  `wpl-builtins.ts` (after `getNewestOrder`), bound in `sim.ts` via
  `stockedPendingOrder()` (oldest unclaimed order whose color is in stock,
  mirroring the old `assignWork` claim loop). FIX for put-away starvation: the
  old `claim order when true` + blind `getOrder()` kept every robot in the
  fulfillment lane forever (there is always *some* order), starving `default`
  put-away. Policy now claims only fillable work; `none => yield` falls through to
  put-away.
- **`charge()` is now a BUNDLED action** — root cause of robots dying: `goTo`
  stops adjacent-or-on, but charger cells are walkable so "arrived" = ON the cell
  (`isAdjacentOrOn` returns d<=0 for walkable goals). The old split policy
  (`if distanceTo(c)==0 charge() else goTo(c)`) plus no reservation-during-travel
  left robots stuck. `actCharge` rewritten to reserve nearest free charger
  immediately + hold through travel + `moveToward` onto the cell + refill on
  connect + release at CHARGED_ENOUGH (0.8) — exactly the old `seekCharger`
  ladder, now one action. Charging rule collapsed to `when currentCharge()<0.3 { charge() }`.
  `charge()` signature UNCHANGED (`fn charge(): Void`); only the binding + its
  `@Library` doc comment changed. `nearestFreeCharger`/`distanceTo` builtins kept
  for manual-control policies.
- **User edits (intentional, keep them)**: `claim order` guard tightened to
  `when !hasOrder()`; `telemetry.test.ts` "delivered-before-TTL" rescoped to a
  deterministic 6x6 / robotCount:1 / TTL 500 scenario with RANGE assertions
  (delivered 50-70, expired 8-15) — we accept some expiry, "mostly high delivery"
  is the bar. NOTE: with 8 robots + 3 chargers, robots still die over long runs
  (charger contention); this is a known tuning gap, NOT a blocker. Deaths cluster
  near t=499/799/1049/... — worth revisiting if we tighten the policy later.
- **Snapshot does NOT serialize `chargerId`/`occupiedBy`** (internal fields) —
  don't be fooled when debugging: reservations work internally even though they
  never appear in `snapshot()`.

### Files touched (session 2)

- `packages/language/src/wpl-builtins.ts` — `getStockedOrder` decl + `charge` doc.
- `packages/harness-server/src/sim.ts` — `getStockedOrder` case, `stockedPendingOrder()`,
  rewritten `actCharge` (bundled reserve/path/connect/refill).
- `packages/harness-server/src/default-policy.ts` — charging rule collapsed to
  `charge()`; claim rule uses `getStockedOrder()` (+ user's `!hasOrder()` guard).
- `packages/harness-server/test/helpers/default-sim.ts` — NEW.
- `fulfillment.test.ts` / `battery-putaway.test.ts` / `telemetry.test.ts` —
  repointed failing behavior tests to `makeDefaultSim`.

### REBUILD REMINDER

Tests resolve `wpl-language` from built `out/`. After editing language src:
`npx tsc -p packages/language/tsconfig.src.json`. After editing harness-server
src: `npx tsc -p packages/harness-server/tsconfig.src.json` (needed if probing
via built JS; vitest transpiles src directly so tests don't strictly need it).

---

## Done (all green unless noted)

1. **Compiler** — `packages/language/src/wpl-compiler.ts`
   - `IrPolicy`/`IrRule`/`IrStmt`/`IrExpr` types + `compilePolicy(policy)`.
   - NOTE: user renamed the `if` node's `then` field to `stmts` (matches AST
     `Branch.stmts`). IR `if` node is `{ kind:'if', cond, stmts, else? }`.
   - Exported from `packages/language/src/index.ts`.
   - Tests: `packages/language/test/compiler.test.ts` — 5 tests PASS.
   - Language pkg: full build + all 22 tests PASS.

2. **Interpreter** — `packages/harness-server/src/interpreter.ts`
   - `runPolicy`, `execStmt`, `evalExpr`, `RobotContext` interface,
     `WplValue`/`WplMaybe`/`WplHandle` types, `Maybe.none()/some()` ctors.
   - Tagged Maybe union; short-circuit and/or; handle equality by `__handle`.
   - Tests: `packages/harness-server/test/interpreter.test.ts` — 10 tests PASS.

3. **Sim refactor** — `packages/harness-server/src/sim.ts` (~1500 lines)
   - Added `import { IrPolicy }` + interpreter imports.
   - Added `private strategy: IrPolicy | undefined` field + `setStrategy()`.
   - Rewrote `stepRobot`: dead-guard → battery drain → death → (no strategy =
     hold) → `runPolicy(strategy, contextFor(robot))`.
   - DELETED: `assignWork`, old `actOnArrival`/`arriveAtPickup`/`arriveAtDropoff`/
     `arriveAtInput`/`arriveAtStore`/`arriveAtCharger`, old `charge`,
     `seekCharger`, `releaseWork`, duplicate `nearestFreeCharger`.
   - ADDED: `contextFor(robot)` + `callBuiltin(robot, fn, args)` dispatch switch;
     bundled action helpers (`actGoTo`, `actCharge`, `actClaimOrder`,
     `actUnclaimOrder`, `actPickupItemForOrder`, `actDeliverTo`,
     `actPickupIncomingDelivery`, `actStoreTo`); `moveToward(robot, cell)` (re-
     targets only when goal changes, preserving path cache); query helpers
     (`nearestChargerCell`, `occupiedByChargerOf`, `countFreeChargers`,
     `oldestPendingOrder`, `newestPendingOrder`, `countPendingOrders`,
     `firstUnclaimedInbound`, `nearestItemForOrder`, `itemLocation`,
     `resolveOrder`); handle encoders (`chargerHandle`, `orderHandle`,
     `itemHandle`, `dropoffHandle`, `storageSlotHandle`); free fns
     (`targetHandle`, `targetArg`, `handleArg`, `numField`).
   - Typechecks clean. Behavior tests fail (expected — no strategy installed).

4. **Default policy** — `packages/harness-server/src/default-policy.ts`
   - `DEFAULT_POLICY_WPL` string. Rules in priority order: keep charging → seek
     charger when low (<0.3) → deliver carried order → fetch ordered item (or
     unclaim if unstocked) → claim order → store carried item → default =
     pickupIncomingDelivery.
   - Claim-then-maybe-release pattern for unstockable orders (nearestItemForOrder
     only works post-claim since it reads robot.orderId).
   - COMPILES CLEANLY (verified via smoke test).

5. **Apply seam** — `packages/harness-server/src/apply.ts`
   - `PolicyCompiler` class (owns Langium services, workspace init once, unique
     doc URI per apply, deletes doc after). `apply(dsl): ApplyResult` =
     `{ok:true, strategy}` | `{ok:false, diagnostics}`. Parse→build(validate)→
     collect error diagnostics→compile.
   - `compileDefaultPolicy()` helper (throws if shipped default fails).
   - `PolicyDiagnostic` type (message + line/char + severity).
   - Typechecks clean.

## Package wiring done

- `packages/harness-server/package.json`: added `"wpl-language": "0.0.1"` dep.
- `packages/harness-server/tsconfig.src.json` + `tsconfig.json`: added project
  reference to `../language/tsconfig.src.json`.
- `npm install` run; workspace symlink present.

## SESSION 3 UPDATE (2026-07-20) — applyPolicy wired, repo gates green, nkx CLOSED

**Status: language 22/22, harness-server 101/101, harness-client 9/9, app 52/52.
Full-repo build/lint/format/test all green. nkx closed.**

### What changed this session

- **`applyPolicy` wired end-to-end** (item #2 DONE):
  - `protocol.ts`: `"applyPolicy"` added to `RpcMethod` + `RPC_METHODS`; new
    `ApplyPolicyParams`, `WirePolicyDiagnostic`, `ApplyPolicyResult` (protocol.ts
    stays import-free — wire diagnostic shape declared inline, mirrors `apply.ts`
    `PolicyDiagnostic`).
  - `session.ts`: added `strategy: IrPolicy | undefined` + `compiler` fields;
    **centralized all 5 sim rebuilds through a private `buildSim()`** that always
    reinstalls the current strategy (kills the "forgot to re-install on rebuild"
    bug class the progress doc warned about). Added `async init()` (compiles +
    installs the shipped default) and `async applyPolicy()` (last-good stays live
    on failure). `dispatch` is now **async** with an `applyPolicy` case.
  - `server.ts`: each connection `session.init()`s before serving; message
    handling serialized behind a `ready` promise chain (answers in receive order,
    never before the default is installed); awaits async dispatch. NOTE: this
    gates ALL frames behind `ready`, not just applyPolicy — a slow compile would
    delay a concurrent getState on the same socket. Accepted (single-presenter
    local harness; correctness > latency). Revisit if latency matters.
  - Tests: 11 sync `dispatch` calls → `await`; +4 session applyPolicy tests
    (init installs default, apply swaps behavior, bad policy keeps last-good,
    coarse-verb dispatch); +1 integration test over the wire (valid + broken).
  - INERT_POLICY test gotcha: the `default` rule may NOT `yield` (validator
    forbids it). To make a valid-but-inert policy, put `rule "hold" when true {
    yield }` FIRST (fires every tick, robots never move) and give `default` a
    real action that is never reached.
- **ADR-0024 amended** — added the "zero cross-reference nodes / fully
  serializable JSON artifact" invariant to the `let`-inlined bullet (clarifies,
  does not reverse; agreed with user).
- **ADR-0022 validation SPLIT OUT** — `warehouse-robotics-sim-u2p` (at-most-one-
  action-per-path). Net-new validator scope the ADR defers; default policy
  already complies. Not part of nkx.

### Files touched (session 3)

- `packages/harness-server/src/protocol.ts` — applyPolicy verb + wire types.
- `packages/harness-server/src/session.ts` — strategy/compiler fields, buildSim(),
  init(), applyPolicy(), async dispatch.
- `packages/harness-server/src/server.ts` — per-connection init() + ready chain.
- `packages/harness-server/test/session.test.ts` — await dispatch + applyPolicy tests.
- `packages/harness-server/test/server.integration.test.ts` — over-the-wire test.
- `docs/adr/0024-...md` — zero-cross-refs invariant sentence.

---

## REMAINING WORK

**ALL nkx items complete. Follow-ups tracked as separate issues.**

1. ~~**Golden regression tests**~~ — ✅ DONE (session 2). See SESSION 2 UPDATE
   above. `makeDefaultSim` helper + 6 tests repointed; default policy verified
   against the sim bindings (surfaced + fixed the put-away starvation and the
   charging/death bugs). 96/96 harness-server tests green.

2. ~~**Wire apply into the session + protocol**~~ — ✅ DONE (session 3). See
   SESSION 3 UPDATE above. `session.ts` / `protocol.ts` / `server.ts`:
   - Session constructs a `PolicyCompiler`, compiles+installs the default at
     startup (async — decide how: lazy on first start, or an async init), and on
     every `new GridSim(...)` (startRun/restartRun/resetToIdle/setScenario/
     reseed rebuild the sim → must re-install the current strategy!).
   - Add an `applyPolicy` RPC verb: dsl in → `{ok, diagnostics?}` out. On ok,
     store the strategy as last-good AND `sim.setStrategy()`. On failure, keep
     last-good. Only dsl + diagnostics/ack cross the wire (artifact stays server-
     internal).
   - IMPORTANT: every sim rebuild in session.ts (5 sites) currently makes a fresh
     GridSim with no strategy — must thread the current/last-good strategy through.
   - Add protocol types for the applyPolicy request/response.
   - Update `session.test.ts` / `protocol.test.ts` / `server.integration.test.ts`.

3. ~~**ADR-0022 deferral**~~ — ✅ SPLIT OUT (session 3) to
   `warehouse-robotics-sim-u2p`. At-most-one-action-per-path validation is net-new
   validator scope the ADR defers; the default policy already complies. Not part
   of nkx.

4. ~~**Full-repo gates**~~ — ✅ DONE (session 3). build / lint / format / test
   all green from root; app package builds fine with the new applyPolicy verb (it
   only imports protocol types — no renderer wiring needed to keep the build
   green; live renderer wiring of applyPolicy is a later slice, not nkx).

5. ~~**Session close**~~ — ✅ DONE (session 3). ADR-0024 amended with the
   zero-cross-refs invariant. nkx closed. Conservative profile — NOT committed/
   pushed; handed off to user.

## Gotchas / notes for next session

- Tests import `wpl-language` by PACKAGE NAME → resolve to built `out/`. After
  editing language src, rebuild: `npx tsc -p packages/language/tsconfig.src.json`
  (the `build` script is plain `tsc` w/ noEmit; emit is via `tsconfig.src.json`).
- Sim `step()` order: spawn inbound/orders → stepRobot (drain+die+runPolicy) →
  expireOrders → tick++. Battery drains BEFORE policy runs (matches old order).
- `moveToward` returns true when adjacent/on target; bundled actions commit only
  when it returns true.
- `actCharge` prefers the robot's already-reserved charger (occupiedByChargerOf)
  then nearest free; auto-releases + flips activity to idle at
  CHARGED_ENOUGH_FRACTION (0.8). `isCharging()` = `activity === "charging"`.
- Determinism (ADR-0008/0011) must hold — the "deterministic given same seed"
  test must still pass with the policy installed.
