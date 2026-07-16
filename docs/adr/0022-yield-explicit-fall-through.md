---
status: accepted
supersedes: ADR-0020
---

# `yield` is an explicit fall-through statement; rule bodies are no longer required to be exhaustive

A rule body may execute a bare `yield` statement to **abandon the current rule and resume evaluation at the next rule in file order, within the same tick** — as if the rule's guard had evaluated false. This overturns ADR-0020, which rejected fall-through. Guards stay cheap booleans; a rule that discovers mid-body it has no useful work (no order to claim, no item to fulfill the order it could claim) can `yield` to the next candidate rule instead of firing a wasted or invalid action.

This ADR supersedes ADR-0020. That ADR's central invariant — "every rule body yields exactly one action on every path, verified statically" — was **described but never implemented**: the validator (`wpl-validator.ts`) checks only that policies have rules, that descriptions are unique, and that bodies are non-empty. The examples in `packages/language/examples/` already rely on empty `match none` arms that produce no action. So `yield` does not break an enforced guarantee; it replaces an aspirational one that no code ever upheld, and makes the "do nothing here" case a deliberate, readable choice rather than an accidental empty arm.

## Semantics

- **Same-tick fall-through.** `yield` continues evaluation at the next rule in file order, in the same tick. A robot may traverse rule 1 → `yield` → rule 2 → `yield` → rule 3 → act. It is exactly "as if this rule's guard were false."
- **No rollback.** `yield` is a pure control-flow jump, not a transaction. Side effects committed before the `yield` (e.g. `claimOrder`) **persist**. The author owns effect ordering — yielding after an action that mutated shared world state (which later robots in the same tick have already observed, per ADR-0008) is a silent state leak, **not** an error today. Transactional rollback was rejected because it fights ADR-0008's sequential-commit determinism.
- **Positional, never by name.** `yield` targets the *next rule by file position*, never by label. This is consistent with, and reinforces, ADR-0021 (rule names are non-semantic) and ADR-0020's surviving principle that priority *is* file order. Reordering rules changes where `yield` lands, exactly as reordering already changes precedence.

## Grammar & placement

- `yield` is a **bare keyword** (no operand, in the spirit of `break`/`continue`), valid **anywhere a statement is** — including inside `match` arms and `if`/`else` branches. There is nothing to yield *to* and no value channel; a `Yield` AST node wraps it so the validator and the future compiler can operate on it.
- Being legal everywhere is deliberate: a `yield` as the *first* statement of a rule is an idiomatic way to **temporarily disable that rule** (bisection / debugging) without deleting it or renumbering the file.
- Statements after a `yield` on the same path are dead code. This is **not** flagged as a validation problem; the editor surfaces it by **dimming** the unreachable statements (semantic tokens), keeping the problems list clean and honoring "the author owns their structuring."

## `default` and the floor

- `default` is now **mandatory at the grammar level** — a policy without a `default` block does not parse. This makes "no fallback" structurally impossible rather than a validation to remember.
- `default` reuses the ordinary rule `Block` (no separate statement production). `yield` is therefore *grammatically* legal inside `default`, but is a **validation error** with a helpful message ("the default rule is the mandatory fallback and cannot yield"). This is the only new validation `yield` introduces. Together, mandatory-`default` (grammar) + no-yield-in-`default` (validation) bound fall-*through*: you cannot yield past the end of the policy.
- **The floor is idle-on-no-action.** Because there is no exhaustiveness check, a rule (including `default`) can still finish a tick without producing an action — e.g. an empty `match none` arm. When any tick produces no action, the robot **idles that tick and re-evaluates next tick**. This is the pre-existing behavior, now the documented universal fallback. "`default` cannot yield" bounds fall-through; it does **not** guarantee `default` acts.

## Explicitly deferred (not built by this ADR)

- **Per-path exhaustiveness / one-action-per-path** — the invariant ADR-0020 promised and never delivered. Still owed; would reuse the closed `Maybe`/`match` machinery (ADR-0006) and the hand-rolled checker (ADR-0005).
- **"No `yield` after an action" static check** — would make "as if the guard were false" true *by construction* (no persisted effects before a `yield`), eliminating the leak footgun above. Deferred until the type checker exists.
- **`yield` opcode in the JSON strategy artifact** (ADR-0015) — the compiler must encode fall-through when policy compilation lands.

## Unchanged ADRs

- **ADR-0008** (sequential atomic ticks): `yield` is intra-tick and single-robot; no rollback keeps it out of the determinism story.
- **ADR-0006** (closed `Maybe`/`match`): `yield` complements empty `none` arms; it does not touch the eliminator.
- **ADR-0021** (rule names non-semantic): reinforced — `yield` is positional.
