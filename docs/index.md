# Documentation

Technical documentation for the Warehouse Robotics Sim (Slot 2).

- **Design of record:** [`../IMPL-PART-2-RESOLVED.md`](../IMPL-PART-2-RESOLVED.md)
  — the resolved Slot 2 design. Build toward the canonical demo walkthrough in §5.
- **Architecture Decision Records:** [`adr/index.md`](adr/index.md) — the
  decisions that constrain the design. Check these before changing anything they
  cover.

## Project structure

The app is a single-stack Electron + React + TypeScript application, built with
electron-vite (three builds: main, preload, renderer) and using Langium for the
policy DSL toolchain.

```
src/
  main/        Electron main process (window + app lifecycle)
  preload/     context-isolated bridge to the renderer
  renderer/    React app
    index.html
    src/
      main.tsx        React entry point
      App.tsx         two-pane shell (ADR-0016)
      shell/          pure, testable UI state (tab machine, default policy)
      components/      LeftPanel, TabbedSurface, SimView, EditorView, MetricsOverlay
      styles.css
  language/    Langium policy DSL
    policy.langium     grammar (stub; the full DSL lands in later slices)
    policy-module.ts   assembles the Langium services
    generated/         parser/AST emitted by `langium generate` (committed)
test/          vitest suite (shell, tab logic, DSL toolchain)
```

## The shell (this scaffold)

The scaffold establishes the end-to-end shape without sim/DSL/AI logic:

- **Left pane** — the AI workflow + control panel (placeholder).
- **Right pane** — a single tabbed surface showing the 3D WebGPU sim **or** the
  Monaco policy editor, one at a time. The metrics + diagnostics overlay is
  pinned over the sim view only (see ADR-0010, ADR-0016).

The tab state is a pure module (`renderer/src/shell/tabState.ts`) so it can be
unit-tested without a DOM. Automatic tab-switching that follows AI activity
(ADR-0016) lands with the agent loop; for now the tab is user-driven.
