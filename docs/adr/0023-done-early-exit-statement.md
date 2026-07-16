---
status: accepted
---

# `done` is an early-exit statement that ends rule evaluation for the tick

A rule body may execute a bare `done` statement to **stop evaluating the policy immediately and end the tick** — no further statements in the current rule run, and no later rule (including `default`) is consulted. It is effectively an empty `return`: it commits whatever side effects have run so far and exits. This gives authors an explicit early exit for the common shape "once I've decided this robot is finished for the tick, don't waste time evaluating the rest of the program."

`done` is the terminating counterpart to `yield` (ADR-0022). `yield` abandons *this* rule and falls through to the next rule in file order; `done` abandons *the whole policy* and falls through to nothing. Together they give the author both directions of non-linear control flow — fall to the next candidate, or stop entirely — without introducing values, labels, or cross-rule references.

## Semantics

- **Whole-policy termination.** `done` ends evaluation for the current robot this tick. Unlike `yield`, it is not "as if the guard were false" — it is "as if the policy ended here." Later rules and `default` are not consulted.
- **No rollback.** Consistent with `yield` (ADR-0022) and ADR-0008, `done` is a pure control-flow jump. Side effects committed before it (e.g. `claimOrder`, `goTo`) **persist**. The author owns effect ordering.
- **No value channel.** `done` is a bare keyword, like `yield`. It is an *empty* return: there is nothing to return to and no value to carry. A `Done` AST node wraps it so the validator and the future compiler (ADR-0015) can operate on it.
- **Idle floor still applies.** `done` does not itself produce an action. A rule that reaches `done` without having committed an action idles this tick and re-evaluates next tick — the same idle-on-no-action floor documented in ADR-0022.

## Grammar & placement

- `done` is a **bare keyword** (no operand), valid **anywhere a statement is** — including inside `match` arms and `if`/`else` branches — mirroring `yield`'s placement rules exactly.
- `done` is **grammatically legal inside `default`** and, unlike `yield`, is **not** a validation error there: `default` is the final rule, so a `done` inside it simply short-circuits the rest of the `default` body. There is nothing to fall past, so the "cannot yield past the end of the policy" concern that motivates the no-`yield`-in-`default` check (ADR-0022) does not apply to `done`.
- Statements after a `done` on the same path are dead code. As with `yield` (ADR-0022), this is **not** a validation error; the editor surfaces it by dimming unreachable statements, keeping the problems list clean.

## Considered options

- **Overload `yield` for both cases.** Rejected: fall-to-next-rule and stop-entirely are genuinely different intents, and collapsing them would make the very-common early-exit case indistinguishable from fall-through in the source. Two distinct keywords keep "what will this robot do?" legible from the text alone (ADR-0013).
- **A `return <expr>` that yields the tick's action.** Rejected for now: actions are already committed by calling the AI tools / world-mutating functions, not by returning a value. A value-carrying return would introduce an expression channel the execution model does not currently have. `done` stays an *empty* return; a value form remains open if the action model ever changes.

## Unchanged / related ADRs

- **ADR-0022** (`yield`): `done` is its terminating sibling and reuses its placement, no-rollback, and dead-code-dimming rules.
- **ADR-0008** (sequential atomic ticks): `done` is intra-tick and single-robot; no rollback keeps it out of the determinism story.
- **ADR-0021** (rule names non-semantic): reinforced — `done` targets nothing by name.
- **ADR-0015** (JSON strategy artifact): the compiler must encode `done` as a terminate opcode when policy compilation lands — deferred, same as the `yield` opcode.
