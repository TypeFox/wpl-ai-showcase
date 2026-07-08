---
status: accepted
---

# Robots are impassable to each other; path with snapshot A* and step one cell per tick

Robots are **impassable to each other** — other robots are moving obstacles, giving a dynamic topology. On its turn a robot runs **snapshot A\*** against currently-occupied cells, then **steps a single cell** along the path. If blocked, it **waits and replans** (yielding legible "queue in the aisle" congestion rather than gridlock).

`goTo(target)` is a **high-level action hiding a cached per-robot path**, auto-invalidated **on block** and **after `recomputePathAfterTicks` ticks** — where `recomputePathAfterTicks` (0..N) is a policy knob exposing a freshness/cost tradeoff the AI can tune from telemetry.

## Consequences

`goTo` carries hidden path state across ticks, so a robot's action is **not purely a function of the current tick** — it is a function of history. This is still deterministic, but implementers must remember the per-robot path cache is real state that survives between ticks (and is what `recomputePathAfterTicks` governs). One-cell-per-tick (ADR-0007) is what keeps collision handling to a single next-cell check.
