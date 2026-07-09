---
status: accepted
---

# oxlint replaces ESLint as the project linter

ESLint (with typescript-eslint) was the initial linter, but it carried two problems: it is slow on a multi-package monorepo, and the flat-config `ignores` pattern caused it to scan build output under `packages/app/out/` when a build ran first (the `out/**` glob only matched at the root, not inside workspace subdirectories). We decided to replace it with **oxlint** — a Rust-based drop-in linter that is 50–100× faster and resolves the scanning issue through a workspace-aware config at the repo root.

The lint script stays `npm run lint`; oxlint is invoked via `oxlint .` with an `oxlintrc.json` at the root. ESLint, typescript-eslint, and all associated plugins are removed as dev dependencies.

## Considered Options

- **Fix the ESLint ignore glob** — `**/out/**` would have fixed the scan bug, but kept a slow, high-dependency linter.
- **Keep ESLint, add oxlint as a fast pre-check** — dual-tool setups double maintenance surface; rejected.

## Consequences

A small number of ESLint rules (e.g. complex `@typescript-eslint/*` type-aware rules) are not yet available in oxlint. The missing rules are accepted as a known gap; type checking via `tsc --noEmit` continues to catch the safety-critical subset.
