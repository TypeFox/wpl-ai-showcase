---
status: accepted
---

# No single headline score; four separate diagnostic metric groups

The obvious way to measure "is the policy good" is one rolled-up score. We **refuse a single headline scalar**: it is gameable and invites exactly the "generic optimizer in a costume" accusation this demo exists to defeat. Instead we keep **four separate diagnostic groups**, always considered together, each mapping ~1:1 onto a DSL concern so AI edits stay targeted and legible:

1. **Orders / service** — fulfilled/min, expired/min, fulfillment rate %, avg latency
2. **Battery health** — avg %, #charging, #dead/critical, charger utilization %, avg wait
3. **Throughput / flow balance** — put-away rate, storage occupancy %, inbound backlog
4. **Motion / congestion** — robot utilization %, blocked-events/min, avg path length

## Consequences

There is no one number to sort on, by design — evaluating a policy means reading the groups against each other (the real multi-objective tradeoff). This keeps the AI's reasoning visibly in-domain ("deprioritize stocking while orders expire") rather than hill-climbing a proxy. Per-color order value starts uniform and is tunable later to manufacture prioritization scenarios.
