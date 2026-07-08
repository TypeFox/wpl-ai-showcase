---
status: accepted
---

# `Maybe` is closed and monomorphic; `match` is its sole eliminator

Fallible queries need an option type. Rather than a general `Maybe<T>` with flow-narrowing, we use **closed, monomorphic** built-ins — only `Maybe<Target>` and `Maybe<Item>`, no general `Maybe<T>`, no nesting (`Maybe<Maybe<T>>`), no user types — and make `match` the **only** way to extract the inner value. New fallible shapes are added explicitly by name if they ever come up.

Because `match` is the sole eliminator, "used a `Maybe` without handling `none`" reduces to a plain type error (a `Maybe<T>` flowing into a `T`-expecting position), so **no flow-narrowing engine is needed**. The checker only verifies: both arms present, the `value` arm binding is typed `T` and scoped to its arm, and `Maybe<T>` never flows into a `T` position (e.g. `let x: Target := nearestFreeCharger()` is an error).

## Consequences

This is the load-bearing legibility decision for the hero beat: "did the AI handle the no-charger case?" is answerable *by eye* — is there a `none` arm or not — and an ill-typed AI edit fails loudly and specifically against the real language server. The cost is expressiveness: adding a new fallible return type is a deliberate, by-name grammar/checker change, not a free generic instantiation. Keeping it closed is what lets the checker stay hand-rolled (ADR-0005).
