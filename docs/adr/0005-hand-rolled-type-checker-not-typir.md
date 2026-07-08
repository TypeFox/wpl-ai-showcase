---
status: accepted
---

# Hand-roll the type checker over the Langium AST instead of using Typir

TypeFox's Typir library is the standard, expected tool for type systems on a Langium language. We are **not** using it here: the type lattice is tiny (base `Boolean`/`Target`/`Item` plus the closed built-ins `Maybe<Target>`/`Maybe<Item>`), and Typir is too heavy for it. The checker is written by hand over the AST and surfaces through the language server as LSP diagnostics.

## Considered Options

Typir would be the reflexive choice and keeps us on the standard path. But the checker only needs to verify a handful of rules (Maybe-flow, both `match` arms present, arm binding typed and scoped, comparison/boolean typing); a hand-rolled pass is smaller, fully legible, and easier to keep in lockstep with the demo's needs than adapting Typir to such a small lattice.

## Consequences

A reader expecting Typir will be surprised — this is deliberate, not an oversight. If the type system grows substantially (general `Maybe<T>`, user types, nesting — all currently excluded, see ADR-0006), reconsider Typir at that point.
