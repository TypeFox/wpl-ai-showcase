# Architecture Decision Records

These record decisions for the Warehouse Robotics Sim (Slot 2) that are hard to reverse, surprising without context, or the result of a real trade-off. Distilled from `GRILLING-NOTES.md`, `IMPL-PART-2.md`, `IMPL-PART-2-RESOLVED.md`, and the beads issue set.

| # | Decision |
|---|----------|
| [0001](0001-standalone-from-langium-studio.md) | Slot 2 is standalone, not a shared codebase with Slot 1 |
| [0002](0002-electron-not-pure-web.md) | ~~Ship as an Electron app, not pure web~~ (superseded by ADR-0017) |
| [0003](0003-single-stack-punt-performance.md) | One TypeScript stack; defer performance work until it bites |
| [0004](0004-per-robot-rule-dsl-no-dispatch-tier.md) | Single per-robot rule DSL, no programmable dispatch tier |
| [0005](0005-hand-rolled-type-checker-not-typir.md) | Hand-rolled type checker over the AST, not Typir |
| [0006](0006-closed-maybe-match-sole-eliminator.md) | Closed monomorphic `Maybe`; `match` is its sole eliminator |
| [0007](0007-quantized-grid-interpolated-render.md) | Quantized grid at tick granularity; interpolate motion in the render layer |
| [0008](0008-sequential-atomic-ticks-index-priority.md) | Sequential atomic ticks in index order; index-priority accepted |
| [0009](0009-snapshot-astar-impassable-robots.md) | Impassable robots; snapshot A\*, one cell/tick; `goTo` hides path state |
| [0010](0010-no-single-headline-metric.md) | No single headline score; four separate metric groups |
| [0011](0011-seeded-input-reseed-is-user-only.md) | Seeded input; deterministic is demo-grade; reseed is user-only (not the AI) |
| [0012](0012-direct-claude-api-harness.md) | Purpose-built direct Claude API loop, not ACP / off-the-shelf SDK |
| [0013](0013-app-owns-workflow-agent-owns-reasoning.md) | App owns the fixed six-step workflow; agent reasons only in the plan step |
| [0014](0014-telemetry-digest-is-strictly-factual.md) | Telemetry digest surfaces symptoms only, never diagnoses |
| [0015](0015-compile-policy-to-json-strategy-artifact.md) | Compile policy to a JSON strategy artifact; decouple sim from grammar |
| [0016](0016-two-pane-auto-switching-ui.md) | Two-pane UI; right pane is sim XOR editor, auto-switching with AI activity |
| [0017](0017-harness-behind-ws-rpc-seam-thin-clients.md) | Harness behind a WebSocket/JSON-RPC seam; web and Electron are both thin clients |
| [0018](0018-oxlint-replaces-eslint.md) | oxlint replaces ESLint as the project linter |
| [0019](0019-biome-for-formatting.md) | Biome for code formatting; no Prettier |
| [0020](0020-first-match-wins-exhaustive-rule-bodies.md) | ~~First-match-wins policy arbitration; rule bodies are exhaustive; no state machine~~ (superseded by ADR-0022) |
| [0021](0021-rule-names-are-non-semantic-optional-labels.md) | Rule names are non-semantic, optional labels; nothing cross-references a rule |
| [0022](0022-yield-explicit-fall-through.md) | `yield` is explicit same-tick fall-through; overturns ADR-0020; `default` mandatory, cannot yield |
| [0023](0023-done-early-exit-statement.md) | `done` is an early-exit statement (empty `return`) that ends rule evaluation for the tick |
| [0024](0024-tree-walk-interpreter-robotcontext-seam.md) | Strategy artifact is an AST-shaped tree walked by an interpreter behind a `RobotContext` seam; builtins single-sourced from `@Library`; `let` inlined at compile time |
| [0025](0025-workflow-phase-events-drive-auto-switch.md) | Workflow phase events (`observing`/`planning`/`editing`/`applying`/`running`/`reported`) push over the subscribe stream and drive the UI auto-switch; one new coarse verb `requestImprovement`; on a successful apply `WorkflowResult.editedSource` writes the AI's edit back into the editor; tools stay server-internal |

---

# ADR Format

ADRs live here (in `docs/adr/`) and use sequential numbering: `0001-slug.md`, `0002-slug.md`, etc.

## Template

```md
# {Short title of the decision}

{1-3 sentences: what's the context, what did we decide, and why.}
```

That's it. An ADR can be a single paragraph. The value is in recording *that* a decision was made and *why* — not in filling out sections.

## Optional sections

Only include these when they add genuine value. Most ADRs won't need them.

- **Status** frontmatter (`proposed | accepted | deprecated | superseded by ADR-NNNN`) — useful when decisions are revisited
- **Considered Options** — only when the rejected alternatives are worth remembering
- **Consequences** — only when non-obvious downstream effects need to be called out

## Numbering

Scan `docs/adr/` for the highest existing number and increment by one.

## When to offer an ADR

All three of these must be true:

1. **Hard to reverse** — the cost of changing your mind later is meaningful
2. **Surprising without context** — a future reader will look at the code and wonder "why on earth did they do it this way?"
3. **The result of a real trade-off** — there were genuine alternatives and you picked one for specific reasons

If a decision is easy to reverse, skip it — you'll just reverse it. If it's not surprising, nobody will wonder why. If there was no real alternative, there's nothing to record beyond "we did the obvious thing."

### What qualifies

- **Architectural shape.** "We're using a monorepo." "The write model is event-sourced, the read model is projected into Postgres."
- **Integration patterns between contexts.** "Ordering and Billing communicate via domain events, not synchronous HTTP."
- **Technology choices that carry lock-in.** Database, message bus, auth provider, deployment target. Not every library — just the ones that would take a quarter to swap out.
- **Boundary and scope decisions.** "Customer data is owned by the Customer context; other contexts reference it by ID only." The explicit no-s are as valuable as the yes-s.
- **Deliberate deviations from the obvious path.** "We're using manual SQL instead of an ORM because X." Anything where a reasonable reader would assume the opposite. These stop the next engineer from "fixing" something that was deliberate.
- **Constraints not visible in the code.** "We can't use AWS because of compliance requirements." "Response times must be under 200ms because of the partner API contract."
- **Rejected alternatives when the rejection is non-obvious.** If you considered GraphQL and picked REST for subtle reasons, record it — otherwise someone will suggest GraphQL again in six months.
