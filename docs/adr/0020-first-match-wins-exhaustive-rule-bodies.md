---
status: superseded by ADR-0022
---

# Policy arbitration is first-match-wins with commit-on-match; rule bodies are exhaustive

> **Superseded by [ADR-0022](0022-yield-explicit-fall-through.md).** Fall-through — rejected below — is now a first-class feature via the `yield` statement. The "exactly one action on every path" invariant this ADR describes was never implemented. First-match-wins ordering and "priority is file order" survive; the no-fall-through and exhaustiveness claims do not.

A policy is an **ordered list of guarded rules plus one mandatory `default`**. Each tick, rules are evaluated top-to-bottom; the **first** rule whose `when` guard is true **fires**, its body runs, and the tick is **over** — no later rule (not even `default`) is consulted. If no guard matches, `default` runs. Every rule body must yield **exactly one action on every path** (every `if` has an `else` or all branches act; every `match` arm acts), verified statically by the type checker.

## Considered Options

We considered a per-robot **state machine with a push/pop state stack** (`pushState`/`popState`, `default` as the un-poppable base state). It is more expressive, but it introduces hidden per-robot mutable state across ticks — which weakens determinism-by-construction (ADR-0008, ADR-0009), makes "what will this robot do?" un-readable from the source alone (you must simulate the stack), and turns editing a policy into authoring a pushdown automaton — a categorically harder task for both the human and the Opus plan step (ADR-0013). Since a guard over world state already *is* the robot's state (`battery < 20%` enters charging behavior whenever true), the stack solves no warehouse behavior the flat model can't, so it was rejected.

We also considered **fall-through** (a firing body may decline to act and evaluation continues). Rejected: it makes "one action per tick" (ADR-0008) a dynamic whole-policy property instead of a static per-rule one, and it silently legalizes omitting a `match none` arm — which would evaporate the hero beat below.

## Consequences

- "Exactly one action per tick" (ADR-0008) becomes a **local, compile-time property of each rule body** rather than something to prove across the whole policy.
- The marquee gating check — "did the AI handle the no-charger case?" — is a **loud, local exhaustiveness error**: omit the `match none` arm and *that rule* fails to compile. This reuses the same exhaustiveness machinery as the closed `Maybe`/`match` design (ADR-0006).
- Priority is legible and editable: it *is* file order. The AI changes priority by reordering or inserting a rule (ADR-0013).
- `default` is a distinct top-level construct, not a rule (see ADR-0021): mandatory, exactly once, last, and the only unguarded block.
