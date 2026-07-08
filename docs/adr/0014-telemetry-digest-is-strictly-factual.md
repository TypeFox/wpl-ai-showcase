---
status: accepted
---

# The telemetry digest surfaces symptoms only and never diagnoses

`getTelemetrySummary` returns a digest that is **strictly factual**: it surfaces symptoms ("4 robots idle at chargers while 12 orders/min expire") and **never diagnoses** ("charging policy is too conservative"). Observation is summary-on-request (raw-by-default is too much) with craftable follow-up queries against a telemetry history/summary store the sim maintains.

## Consequences

The diagnostic leap from symptom to cause is precisely the in-domain reasoning this demo sells, so it **must remain the AI's**, not the harness's. If a well-meaning implementer adds interpretation to the digest ("this suggests..."), the demo silently starts crediting the app for the AI's core skill — so keep the digest descriptive. This is the observation-side complement to ADR-0013 (app supplies facts, agent supplies reasoning).
