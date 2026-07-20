---
status: accepted
---

# Workflow phase events drive the UI auto-switch; the harness pushes phases, the client never reads tools

A conversational improvement request enters the harness through **one new coarse verb** (`requestImprovement`, params `{request, policySource}` where `request` is the user's verbatim message). The harness runs the fixed six-step workflow (ADR-0013) server-side and returns the before/after `WorkflowResult` as the RPC response. As the workflow advances it emits **named phase events** (`observing`, `planning`, `editing`, `applying`, `running`, `reported`) on the existing `subscribe` stream as a new `HarnessEvent` kind. The client maps phases to the two-pane auto-switch (ADR-0016): `editing` → editor tab, `running`/`observing` → sim tab.

On a **successful apply** the `WorkflowResult` also carries the AI's final edited policy text as `editedSource`, and the client adopts it into the Monaco model so the visible editor matches what is now running server-side — this is what makes ADR-0016's "switch to the editor to *watch the edits land*" literally true. A **blocked** apply omits `editedSource`: the previous policy keeps running (ADR-0015), so the editor is left untouched rather than showing a draft that was rejected. `policySource` is still the seed the AI works from; the write-back is the return leg, and only on success.

This is the concrete realization of ADR-0013/0016/0017, not a new axis of decision — but the *contract* (the named phase set, and the fact that the pane follows pushed phases rather than the client inferring activity) is worth recording.

## Considered Options

- **Client infers AI activity from tick/state events.** Rejected: the auto-switch would have to reverse-engineer "the AI is editing now" from side effects. The phase is authoritative on the server (where the workflow runs, ADR-0017) — push it, don't infer it.
- **Remote the tool calls so the UI watches `writePolicy` land.** Rejected outright by ADR-0017: the seven tools stay server-internal. The UI watches *phases*, not tool calls.

## Consequences

- `runWorkflow` takes an optional `onPhase` callback so `agent/` emits phases without importing anything from the protocol/DOM (ADR-0017 keeps the agent package Node-pure). The session wires `onPhase` to the event stream.
- The phase set is small and fixed; adding a phase is a protocol change (a new `HarnessEvent` payload value), consistent with ADR-0017's "coarse, stable surface."
- One pass per request, no auto-retry on the metric outcome (ADR-0013): `reported` is terminal for a request; the human starts the next pass.
- `editedSource` rides the existing `WorkflowResult`/`WireWorkflowResult` mirror with no new mapper (the result is serialized as-is over WS/JSON-RPC, ADR-0017). The client does not add a new event or verb for the write-back: the left panel sets the shared working-draft on a successful apply and the editor view watches that draft and writes it into the live model, so the seam stays coarse and the DOM/editor code never touches the tools.
