---
status: accepted
---

# The app owns a fixed six-step workflow; the agent owns reasoning only in the plan step (no open-ended autonomy)

A conversational request (e.g. "orders are expiring — improve delivery") dispatches a **fixed, scripted six-step workflow**, not open-ended agent autonomy:

1. observe current metrics (if the sim is running)
2. read the current policy
3. **plan** the improvement w.r.t. observed state — *the only free/reasoning step*
4. apply the change (gated by the type checker / language server); skipped if the agent already applied its final draft
5. wait for apply
6. restart the sim (same seed) and observe results; skipped if the agent already restarted

The workflow runs **one pass per request** and terminates with a before/after findings report. There is **no auto-retry on metric outcome** — the human reads the results and closes the loop between passes. (Step 3 does run a bounded 2–3-try self-correction sub-loop, but only to reach a *valid/compiling* policy against real LSP diagnostics — a mechanical gate, not autonomy.)

**Amendment: the agent may apply its own result.** Step 3 offers `applyAndRestart` from the first turn, so the agent can install and restart on the policy it settled on. This does not reopen autonomy: step 3 still has no telemetry tools, so the agent cannot observe the outcome and iterate within a pass. The app still owns observe, read, and the report, and still applies the final draft itself when the agent did not (or edited the draft after applying), so a pass lands the same way regardless of model behavior. The "after" observation runs on a headless shadow sim of the same seed, so the visible sim restarts at tick 0 rather than being fast-forwarded through the horizon.

## Considered Options

Full agent autonomy (let the model observe→edit→re-run in a loop until metrics improve) is the flashier pitch, but it makes reliability model-dependent and would be fooled by randomized-mode variance, drifting toward "hill-climb until the number looks good." Fixing the procedure in app code makes **reliability model-independent** and keeps the demonstrated skill the genuine in-domain reasoning in step 3.

## Consequences

The app, not the model, guarantees the demo lands the same way every run. Auto-retry on metric outcome is explicitly excluded. This pairs with the strictly-factual telemetry digest (ADR-0014): the app hands over symptoms, the agent supplies the diagnosis, and that diagnostic leap is the thing being sold.
