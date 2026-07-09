---
status: accepted
---

# Biome for code formatting; no Prettier

The project had no code formatter. We evaluated Prettier and Biome; we chose **Biome** because it ships as a single binary with zero transitive npm dependencies, runs significantly faster than Prettier, and pairs naturally with the oxlint decision (ADR-0018) in keeping the toolchain lean and Rust-native where possible.

Biome is configured via `biome.json` at the repo root. Two scripts are added:

- `npm run format` — check only (used in CI)
- `npm run format:fix` — apply formatting in place

Biome's formatter covers TypeScript, TSX, JSON, and JSONC out of the box; no per-language plugin plumbing is needed.

## Considered Options

- **Prettier** — the obvious choice but adds plugin dependencies for TypeScript and React, and is slower.
- **No formatter** — deferred to avoid bike-shedding, but inconsistent style was already visible across packages in the monorepo.

## Consequences

Editors that rely on the Prettier VS Code extension will need to switch to the Biome extension (`biomejs.biome`) for format-on-save. The Biome config is intentionally minimal: defaults plus 4-space indentation (`indentStyle: space`, `indentWidth: 4`), the linter and assist actions left disabled so oxlint (ADR-0018) remains the sole linter, and the same build-output and generated-code paths excluded that oxlint ignores. Formatting rules can be tightened later without an ADR, since style choices are easy to reverse.
