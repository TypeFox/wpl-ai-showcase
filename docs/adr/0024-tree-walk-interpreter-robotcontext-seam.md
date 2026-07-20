---
status: accepted
---

# The strategy artifact is an AST-shaped tree walked by an interpreter behind a `RobotContext` seam

ADR-0015 decided *that* the policy compiles to a JSON strategy artifact and that queries/actions bind to real sim operations; it left *how* the artifact is shaped and executed open. This ADR resolves that (beads issue nkx): the artifact is an **AST-shaped tree** — rules → statements → nested expression nodes, a near-1:1 lowering of the Langium AST — and the sim executes it with a small **recursive tree-walker** (`execStmt` + `evalExpr`), not a flattened instruction stream, a stack/bytecode VM, or synthesized JS run through `eval`/`new Function`.

The interpreter depends only on a narrow **`RobotContext` interface** — the sim implements it; queries return plain values / a tagged `Maybe`, actions call into existing sim primitives. The interpreter does not import `WarehouseSim` and can be unit-tested against a fake context with no sim standing up.

## Considered options (and why tree-walk won)

- **Synthesized TS/JS + `new Function`** — rejected: contradicts ADR-0015 (grammar/sim coupling returns through the generated code), adds an eval/injection surface in the node harness, and is neither serializable nor inspectable across the ADR-0017 WS seam.
- **Flat instruction array / bytecode VM** — rejected: WPL has no loops, no recursion, no user functions (ADR-0004); linearizing control flow into jumps buys nothing and costs a compiler pass plus a program counter. The language is small enough that the tree *is* the program.
- **AST-shaped tree, tree-walked** — chosen: the compiler is a near-1:1 lowering, the interpreter is a small `execStmt`/`evalExpr` pair, and both are the easiest to write correctly and to debug.

## Execution model

- **Uniform call dispatch.** Every builtin call lowers to `{ kind: 'call', fn, args }`; the interpreter resolves `fn` against the `RobotContext` and does *not* structurally distinguish query from action — the sim's implementation of that method decides whether it reads state or commits an effect.
- **Actions are immediate, precondition-guarded side-effects.** The policy re-runs top-to-bottom every tick, so a multi-tick action sequence emerges over ticks rather than within one walk. `goTo(t)` sets the goal and steps one cell toward `t` (ADR-0009); `charge()` refills only when the robot is already on a charger and is otherwise a no-op — the author reaches "am I there yet?" through a query (`isOnCharger()`), never by sequencing `goTo(c); charge()` in one body. This keeps "one action per tick" (ADR-0008) intact without the interpreter tracking "did anything commit?".
- **Builtins are declared once, in an `@Library` WPL file.** The grammar's library mode (`@Library` + `FunctionDecl`/`PrimitiveTypeDecl`) is the single source of truth for builtin signatures: the type checker validates against it, the compiler emits calls keyed by the declared name, and `RobotContext` implements one method per name. Adding a builtin is "edit the library file + add the sim binding" — drift between the grammar, checker, compiler, and sim is structurally impossible because there is one signature list.
- **`let` is inlined at compile time.** `let` bindings are a source-authoring convenience; the compiler substitutes each let-`Ref` with its expression tree and drops `LetDecl`, so `LetDecl` and let-`Ref` never reach the runtime. Queries are pure read-only ambient reads, so duplicating a query across inlined uses only recomputes a cheap value — no observable behavior change. The runtime environment therefore holds **only `match` value-arm bindings** (a `match` param is bound by unwrapping a `Maybe` at runtime and cannot be inlined), scoped lexically to its arm per ADR-0006. Memoizing duplicated query calls per robot-tick was considered and rejected as premature for a bounded policy evaluated 8×/tick. As implemented this generalizes to a stronger invariant: **the compiled IR contains zero cross-reference nodes** — every `Ref` is resolved at compile time (let-`Ref` → inlined expression tree; `Call.call` cross-ref → the resolved builtin name string; a `match` param → `{ kind: 'param', name }` keyed by string), so the artifact is fully serializable JSON and the runtime env is the sole binding surface, holding only match value-arm params.
- **`Maybe` is a tagged union at runtime** — `{ some: false }` | `{ some: true, value }` — which `match` destructures on the tag (ADR-0006). Not `null`/value, to avoid conflating "absent" with a legitimately falsy field on a `Target`/`Item`.

## Fail-safe apply (refines ADR-0015)

`applyPolicy(dsl)` runs **server-side** (ADR-0017): parse → typecheck → compile to the JSON tree, and the live artifact is swapped **only on full success** — atomically. Any error returns diagnostics and leaves the running artifact untouched, satisfying ADR-0015's "last-good stays live." The sim caches the compiled tree object and tree-walks it every tick; compilation cost is paid **once per apply, not per tick**, which is what makes recompile-and-apply cheap for a policy that is static until edited. Only DSL text and diagnostics/ack cross the WS seam; the compiled artifact is server-internal.

## Refactor cut line

The interpreter replaces **only the decision** — the hardcoded priority ladder (survival → fulfillment → put-away in `stepRobot`, and the fulfillment-then-put-away ordering in `assignWork`) is deleted and re-expressed as the shipped **default `.wpl`**, which loads at startup with the sim already running and doubles as a golden regression test. Every sim **primitive** stays: `goTo` path-caching, arrival mechanics (`arriveAt*`), spawning, battery drain, `findStock`/`nearestDropoff`/etc. Actions and queries on `RobotContext` are thin wrappers over these existing ops. A full rewrite of the 1452-line sim around the interpreter was rejected — too large a blast radius on working, ADR-pinned deterministic behavior (ADR-0008, ADR-0009).

## Relationship to ADR-0022 (dispatch semantics unchanged)

Per-tick arbitration is exactly ADR-0022's: the first true `when` guard owns the tick; its body runs top-down; it may act, do nothing (idle-on-no-action floor), or `yield` to the next rule in file order; `default` is the mandatory floor and cannot yield. This ADR does not touch that. It does commit to **implementing one item ADR-0022 deferred to "when policy compilation lands"**: a validation that a rule body commits **at most one action per path**, so the interpreter never has to define what a second committed action in a body means. Because both `match` arms are required by intent (ADR-0006), "do nothing this tick" stays a visible, deliberate choice in source rather than an accident. The remaining ADR-0022 deferrals — encoding `yield` in the artifact (now an AST node in the tree) and the "no `yield` after an action" check — are owned by the nkx implementation and a later validation pass respectively.
