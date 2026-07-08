---
status: accepted
---

# Compile the policy to a JSON strategy artifact that the sim executes; decouple the sim from the grammar

The DSL does not drive the sim directly. Instead: `policy.dsl → (Langium) → JSON strategy artifact → sim tick-loop`. The sim's per-robot decision loop reads the **compiled artifact**, so it stays **decoupled from grammar changes** — the same text-in / artifact-out / real-toolchain shape as Slot 1.

The DSL's query functions and actions bind to real sim operations at this layer (`nearestFreeCharger()` resolves against the actual chargers, `goTo()` drives the real snapshot-A\* pathing, `claim`/`deliver`/`store`/`charge` act on real orders/items/containers). A **type-check failure must not crash the sim** — the last-good strategy stays live.

## Consequences

Grammar and sim can evolve independently across the artifact boundary. The last-good-on-failure rule is a load-bearing seam for the AI self-correction loop (ADR-0013): the AI can propose an ill-typed policy, watch it fail against real diagnostics, and fix it, all without the running sim ever going down.
