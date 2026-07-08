---
status: accepted
---

# Input is seed-generated; deterministic mode is demo-grade; the reseed button is user-only (never exposed to the AI)

The input stream (order and inbound-item arrivals — timing/color/target) is generated from a **seed**. **Deterministic mode pins the seed**, so every restart replays an identical workload and a policy change is the *only* variable — this is the demo-grade mode that makes before/after honest and reproducible. Randomized mode re-rolls the seed to test generalization (report averages/variance, deferred as headline).

Critically, the **"reseed" button is exposed to the human presenter only and is never available to the AI** as a tool. The presenter decides when conditions change, then pins the seed; the AI always faces a stated, constant workload.

## Consequences

This is a deliberate scoping of the AI's control surface: it can read telemetry, edit policy, and apply+restart, but it **cannot** change the workload it is being judged against. That guarantee is what makes "the fix demonstrably worked on an identical workload" a true claim, and it prevents the AI from (accidentally or otherwise) moving the goalposts. Tool authors must not add reseed to the agent tool surface (ADR-0012).
