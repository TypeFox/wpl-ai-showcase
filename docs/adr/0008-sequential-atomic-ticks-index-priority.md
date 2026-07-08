---
status: accepted
---

# Ticks are sequential and atomic in index order 0→7; index-priority is accepted (no fairness rotation)

With 8 robots, the tempting model is to evaluate them "simultaneously," which then needs conflict resolution for claim races and same-cell moves. Instead, robots evaluate **sequentially in fixed index order 0→7**, and each robot's action **commits before the next evaluates**. So if robot 2 claims an order, robot 3 already sees it gone — no parallelism, no claim races, no move conflicts.

We **accept the resulting index-priority bias** (lower-index robots get first pick) and do **not** add a fairness rotation.

## Consequences

The whole sim is fully deterministic given a fixed input stream (ADR-0009), which is what makes honest before/after comparisons possible. The trade-off is a systematic advantage for low-index robots; this is deemed acceptable for the demo and is the direct enabler of emergent, race-free order claiming (ADR-0004). Adding fairness later would reintroduce the ordering questions we cut.
