---
status: accepted
---

# Scarce resources are reserved explicitly from the DSL; the policy owns the thresholds

Chargers and storage slots are scarce, and a robot walks toward one over many
ticks (ADR-0009: one cell per tick). A non-reserving "nearest free" query is
unstable under contention: two robots commit to the same last slot, or the
target shifts mid-walk as other robots fill and drain storage. We resolved this
in the DSL rather than inside the sim. Scarce resources are acquired by explicit
reserving builtins (`reserveCharger()`, `reserveStorageSlot()`), held stably for
the whole approach, and given up explicitly (`releaseCharger()`, or consumed by
`storeTo()` on drop-off). The `charge()` action was unbundled to match: it no
longer seeks a charger, and no longer auto-releases at a hardcoded high-water
mark. It refills one tick's worth and nothing else, so the release threshold
lives in the policy text.

## Why the sim does not own the thresholds

The bundled action was simpler: one `charge()` that sought a charger, refilled,
and stopped when full. But it hid a policy decision, the high-water mark, inside
the sim where the AI cannot see it, reason about it, or change it. Charging
economics are exactly the kind of trade-off this demo exists to make editable:
how low to let the battery run, how full to top up, and how much hysteresis to
keep between the two so robots do not thrash on and off the chargers. The
shipped default policy now states that as a legible 0.3 seek / 0.8 release pair
(`harness-server/src/default-policy.ts`) that the AI can tune in the plan step
(ADR-0013). The same argument applies to storage: `reserveStorageSlot()` turns
"do not let the target move under me" into a visible call rather than a hidden
sim heuristic.

## Considered options

- **Keep the bundled `charge()`** (rejected): fewer builtins, but the threshold
  stays unreachable from the DSL, which is the opposite of what ADR-0004 and
  ADR-0013 are for.
- **Parameterize it as `charge(targetLevel)`** (rejected): exposes the
  high-water mark but not the seek threshold or the release moment, and it still
  bundles seeking with refilling, so a robot cannot discover that all chargers
  are taken and `yield` to the next rule (ADR-0022).
- **Reserve implicitly inside the sim** (rejected): every action would have to
  guess whether the robot meant to commit, and the AI would have no way to
  express "only reserve if I actually intend to charge."

## Consequences

- **Both variants stay in the builtin surface.** `nearestFreeCharger()` and
  `nearestFreeStorageSlot()` remain as non-reserving one-shot queries next to the
  reserving forms. The docstrings carry the distinction, because picking wrong
  fails silently: a multi-tick walk toward a non-reserved target is precisely the
  thrashing the reservations exist to prevent.
- **Reserving builtins are actions and queries at once.** `reserveCharger()`
  returns `Bool` and `reserveStorageSlot()` returns `Maybe<Target>`, so the type
  checker sees a query while the sim performs a commitment. Calling one inside a
  guard reserves.
- **Reservations are two-sided and must not leak.** One is live only while the
  robot-side id and the resource-side entry agree (`reservedContainerOf` in
  `sim.ts`), so a reservation cleared on one side is never mistaken for held.
  Every path that abandons work has to give the resource back: `park()` releases
  dangling claims unconditionally, and `reserveCharger()` drops a merely-reserved
  job (never a carried item) when it commits. A leaked claim pins the inbound
  queue at its cap and starves put-away and then fulfillment, which was a real
  bug before these releases were added.
- **Idempotence is load-bearing.** The policy re-runs from the top every tick
  (ADR-0024), so a robot mid-approach calls the reserving builtin again each
  tick. Both return the resource already held instead of acquiring a second one.
