# Project Instructions for AI Agents

This file provides instructions and context for AI coding agents working on this project.

## Architecture Decision Records (ADRs)

Design decisions of record live in `docs/adr/` (see `docs/adr/index.md` for the list and the format guide). They capture decisions that are hard to reverse, surprising without context, or the result of a real trade-off — distilled from the grilling/spec docs.

**Respect the ADRs when making design decisions.** Before proposing or implementing anything that touches an area an ADR covers, check `docs/adr/` and stay consistent with what's recorded there. Many ADRs are deliberately counter-intuitive (e.g. hand-rolled type checker instead of Typir, no single headline metric, reseed hidden from the AI) — do not "fix" a decision that was made on purpose.

**ADRs can change, but only with justification.** If new information makes an ADR wrong, don't silently deviate:

1. Surface the conflict — say which ADR is in tension and why.
2. Get the change agreed with the user.
3. Record it: either update the ADR in place, or supersede it (add a new numbered ADR and set the old one's `status:` frontmatter to `superseded by ADR-NNNN`). Never leave code and ADRs disagreeing.

A decision not covered by an existing ADR that meets the bar in `docs/adr/index.md` ("When to offer an ADR") should prompt you to offer a new one.


## Build & Test

This is an **npm workspaces monorepo** (`packages/*`). Root scripts fan out to
the workspaces; per-package scripts do the specific work.

```bash
npm install          # install all workspace dependencies (Node pinned in .nvmrc)
npm run build        # tsc -b tsconfig.build.json (project refs, whole repo)
npm run build:core   # build the core packages (language, cli, extension, harness-client, harness-server)
npm run build:app    # build only wpl-app
npm run lint         # oxlint across the whole repo (single root pass)
npm run format       # biome format check across the whole repo
npm run format:fix   # biome format, applied in place
npm run knip         # knip dead-code / unused-dependency check
npm test             # run `test` (vitest) in every workspace
npm run clean        # clean build output across workspaces
npm start            # dev-launch the app (alias for `npm run dev -w wpl-app`)
```

Per-package scripts you will reach for often (run from the package dir or with
`npm run <script> -w <package>`):

```bash
# packages/app (the Electron + web React app, wpl-app)
npm run dev -w wpl-app          # launch the Electron app in development
npm run dev:web -w wpl-app      # launch the web target via Vite
npm run typecheck -w wpl-app    # tsc --noEmit
# `dev`/`build` first run `sync:ls-worker`, which builds ls-worker and copies
# the bundle into src/renderer/src/editor/generated/ for the Monaco language client

# packages/language (the DSL toolchain, wpl-language)
npm run langium:generate -w wpl-language   # regenerate parser/AST from wpl.langium
```

The generated Langium code under `packages/language/src/generated/` is not committed, but will be generated from a top level `npm run build`.

**Linting is oxlint (ADR-0018).** ESLint, typescript-eslint, and their plugins
are gone; the repo lints in a single root pass via `npm run lint` (`oxlint`)
configured by `.oxlintrc.json` at the root. Build output (`out/`, `out-web/`,
`dist/`) and generated Langium code (`**/generated/**`) are excluded there.
**Formatting is Biome (ADR-0019).** `npm run format` checks and
`npm run format:fix` applies 4-space formatting across the repo, configured by
`biome.json` at the root with the same build-output and generated-code paths
excluded as oxlint. Biome runs as a *formatter only* — its linter and assist
actions are disabled so oxlint stays the sole linter. Run `format:fix` (or wire
up format-on-save with the `biomejs.biome` editor extension) before committing.

## Architecture Overview

A single TypeScript stack split into npm workspaces (see ADR-0003, ADR-0017).
The harness lives behind a WebSocket/JSON-RPC seam so the same client code
serves both the Electron and web targets:

- **`packages/language/`** (`wpl-language`) — the Langium policy DSL (WPL).
  `src/wpl.langium` is the grammar; `langium generate` emits the parser/AST into
  `src/generated/`; `wpl-module.ts` assembles the Langium services and
  `wpl-validator.ts` layers in custom validation. The hand-rolled type checker
  and closed `Maybe`/`match` design live here (ADR-0005, ADR-0006).
- **`packages/harness-server/`** (`wpl-harness-server`) — Node-only harness
  (ADR-0012, ADR-0017). Owns the sim, the scripted AI workflow, and the 7 AI
  tools; exposes **only** coarse verbs (`startRun`/`stopRun`/`getState`/
  `subscribe`) over WS/JSON-RPC (`protocol.ts`, `session.ts`, `server.ts`).
  `bin/harness.js` is the sidecar entry point. No Electron/DOM imports.
- **`packages/harness-client/`** (`wpl-harness-client`) — the shared DOM client
  (native `WebSocket`) imported identically by the Electron renderer and the web
  target. The AI tools never cross the wire.
- **`packages/app/`** (`wpl-app`) — the React app, built with **electron-vite**
  (`electron.vite.config.ts`: main/preload/renderer) for Electron and a separate
  Vite config (`vite.web.config.ts`) for the web target. `src/main/` is the
  Electron main process (forks the harness as a sidecar), `src/preload/` the
  context-isolated bridge, `src/renderer/` the React shell. The shell is
  two-pane (ADR-0016): a left AI/control panel and a right tabbed surface
  showing the 3D WebGPU sim **or** the Monaco policy editor, with a metrics
  overlay over the sim. Pure UI state (the tab machine) lives in
  `renderer/src/shell/` so it is unit-testable without a DOM. The policy editor
  (`renderer/src/editor/wplEditor.ts`) runs a Monaco language client against the
  bundled WPL language server (see `ls-worker` below).
- **`packages/ls-worker/`** (`ls-worker`) — the WPL language server bundled as a
  standalone worker (`src/main.ts`, esbuild). `wpl-app`'s `sync:ls-worker` script
  builds it and copies the bundle into `renderer/src/editor/generated/` so the
  Monaco editor gets full WPL LSP (diagnostics, completion) in-browser.
- **`packages/cli/`** (`wpl-cli`) — a command-line entry to the DSL toolchain.
- **`packages/extension/`** (`wpl-language-extension`, displayName
  `warehouse-policy-language`) — the VS Code extension packaging the WPL language
  client/server.

## Conventions & Patterns

- Coding standards should adhere to strict TypeScript,
  named exports, JSDoc on public functions, `eqeqeq`, no `any`, curly braces on
  every `if`, `for..of` over `.forEach`.
- Keep pure logic (state machines, transforms) out of `.tsx` components so it is
  directly testable; components stay thin.
- The renderer reaches the harness **only** over WS via `wpl-harness-client` — no
  value imports of `wpl-harness-server`, and no imports of the sim, the workflow, or
  the AI tools (ADR-0017). The one carve-out is `import type { … } from
  "wpl-harness-server/protocol"`: that subpath is the authored home of the wire types
  and type imports are erased at build, so those imports are correct — leave them
  alone. `no-restricted-imports` in `.oxlintrc.json` enforces exactly that shape over
  `packages/app/src/renderer/**`.
- Respect the ADRs in `docs/adr/` before changing anything they cover.
