---
status: accepted
---

# Two-pane UI: right pane is a single tabbed surface (sim XOR editor) that auto-switches to follow AI activity

The UI is two panes. **Left** is the AI workflow + control panel (the interaction surface). **Right** is a *single tabbed surface* showing **either** the 3D sim **or** the Monaco policy editor — one at a time, never both — with a metrics + diagnostics overlay tied to the 3D view only. The right pane **auto-switches** to follow AI activity: to the editor when the AI edits the policy (watch the edits land), back to the sim when it runs (watch the effect).

## Considered Options

A three-pane layout showing sim and editor side-by-side is the obvious way to "see everything." We rejected it: splitting attention across editor + sim at once kills information density. The XOR-tabbed, auto-sequencing pane *is* the "reasoned edit → visible effect" narration — attention is always on the one thing that matters at that moment.

## Consequences

The metrics/diagnostics overlay lives on the sim view only and disappears when the pane shows the editor (editor stays clean = just the policy). Startup loads the default policy with the sim **at its initial state, not running**: the first frame is visible immediately, and the presenter starts the run with Run. (This revises the original "already running" startup: an untouched initial frame lets the presenter frame the demo before anything moves.) The sim view's status line reports where the run stands (initial state, running, paused) and flags a lost harness connection or missing WebGPU as an error. This binds the UI tightly to the six-step workflow phases (ADR-0013).
