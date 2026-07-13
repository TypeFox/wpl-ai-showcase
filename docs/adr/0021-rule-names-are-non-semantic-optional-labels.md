---
status: accepted
---

# Rule names are non-semantic, optional labels — nothing cross-references a rule

A rule may carry an optional name (`rule survive when …`), but the name is **purely a human/telemetry label**. Nothing in WPL ever refers to a rule by name: firing is by guard, precedence is by file position (ADR-0020), and `default` is its own construct — so a rule name is **not a cross-reference / link target**. It exists for legibility, telemetry (e.g. "rule `survive` fired 40×"), and debug inspection of the matched rule. The name is typed as `ID` (so use `fulfill_urgent`, not `fulfill-urgent`, since `ID` disallows hyphens).

## Considered Options

The `name=ID` on `Rule` was carried over from the hello-world stub grammar, where `name` existed *because* another rule cross-referenced it (`person=[Person:ID]`). In WPL nothing links to a rule, so the name earns its place only as documentation. We keep it (optional) rather than dropping it because it is a zero-cost debugging and telemetry handle. Introducing any name-based reference — "run after rule X", enable/disable by name — was rejected: it would smuggle back the coordination/dispatch complexity deliberately cut in ADR-0004.

## Consequences

- No linking machinery or name-uniqueness enforcement is required for correctness. A warning-level uniqueness validator is optional, and only worth adding if telemetry keyed by rule name ships.
- Because names are non-semantic, a future contributor must not make a specific name special (e.g. treating a rule named `survive` differently). Behavior comes from the guard and file position, never the label.
