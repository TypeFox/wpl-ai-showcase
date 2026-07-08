---
status: accepted
---

# Policy DSL is a single per-robot rule language, with no programmable dispatch tier

The natural warehouse model has two policy tiers: a central dispatcher assigning orders and per-robot behavior. We deliberately cut the dispatch/system tier. The DSL has a **single scope: per-robot rules** — each robot evaluates the rule set every tick to choose its own next action, and order assignment *emerges* from idle robots competing to `claim` work rather than from a central dispatcher. Global state (pending orders, chargers, item locations) is exposed only as read-only, query-able ambient info plus a fixed non-programmable global-policy config layer.

## Considered Options

A two-tier programmable policy (dispatch + per-robot) is technically more correct and more expressive, but it is more complexity than the demo warrants — the hero beat is the AI reasoning in-domain and editing a legible policy, and one tier delivers that with far less surface area.

## Consequences

Index-order tick evaluation (see ADR-0006) is what makes emergent claiming deterministic and race-free. If a scenario ever genuinely needs system-level coordination, adding a second tier is a significant grammar and type-system change.
