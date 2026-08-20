# wpl-language

The **Warehouse Policy Language (WPL)** toolchain. WPL is a small, statically
typed DSL for writing the policies that drive warehouse robots in the
simulation. A robot evaluates its policy every tick to decide what to do next:
recharge, fetch, deliver, store, idle, and so on.

The package is built on [Langium](https://langium.org). It provides the grammar
and generated parser/AST, the language services (validation, hover, completion),
a hand-rolled type checker, the built-in standard library, and a compiler that
lowers a type-checked policy into a self-contained JSON artifact the sim runs.
The CLI, VS Code extension, bundled language-server worker, and the app's Monaco
editor all depend on the services exported from here.

## The language at a glance

A policy is an ordered list of `rule`s ending in a `default`.

Rules are evaluated top down each tick, and the first rule whose `when` guard matches claims the tick, so order encodes priority.

Queries such as `currentCharge()` are pure reads; effectful functions such as `goTo` drive the robot. A `Maybe<T>` must be unwrapped with `match` before use. `yield` hands off to the next rule and `done` ends the tick.

```wpl
rule "recharge when low" when currentCharge() < 0.2 {
    let dest : Maybe<Target> = nearestFreeCharger()

    match dest {
        none => {
            // every charger is taken; nothing to do but wait
        }
        value(charger: Target) => {
            goTo(charger)
        }
    }
}

default {
    if (pendingOrderCount() == 0) {
        pickupIncomingDelivery()
    } else {
        done
    }
}
```

Policy files use the `.wpl` extension. See `examples/test.wpl` for a complete,
commented policy.

## Install

This package is part of the monorepo and is not published standalone. Install
from the repository root so all workspaces are linked:

```bash
npm install          # from the repo root
```

Node is pinned in the repo's `.nvmrc` (requires Node `>=20.10.0`, npm
`>=10.2.3`).

## Build

```bash
npm run build            # tsc; emits to ./out
npm run build:clean      # clean, then build
npm run clean            # remove ./out and *.tsbuildinfo
```

The parser, AST, and syntax files under `src/generated/` are generated from
`src/wpl.langium` and committed so tests and typecheck run standalone.
Regenerate them whenever you change the grammar, then rebuild:

```bash
npm run langium:generate     # generate from src/wpl.langium
npm run langium:watch        # regenerate on every grammar change
```

## Test

Tests run on [Vitest](https://vitest.dev):

```bash
npm test                     # run all suites
npm test -- --watch          # watch mode
npm test -- parsing          # run a single suite by name
```

The suites in `test/` cover the toolchain end to end: parsing, linking,
validation, the standard library, and the JSON compiler.

## Working with it

Consume the toolchain by creating the services and driving a document through
them:

```ts
import { EmptyFileSystem } from "langium";
import { createWplServices } from "wpl-language";

const { Wpl } = createWplServices(EmptyFileSystem);
// Wpl.parser, Wpl.references, Wpl.validation, ...
```

To go from source text to an executable artifact: parse and link the document,
run `typecheck` on the resulting `Policy`, then `compilePolicy` it to the JSON
IR that the sim interpreter runs.

When changing the grammar, regenerate `src/generated/`, update the type checker,
validator, and compiler if the AST shape changed, then rebuild and test.

Several language decisions (the closed `Maybe`/`match` design, the hand-rolled type
checker, the JSON-artifact compiler) are recorded in `docs/adr/`; keep changes
consistent with them.

Lint and format run as single passes from the repo root, but generated code is
excluded from both:

```bash
npm run lint         # oxlint
npm run format       # biome format check
npm run format:fix   # biome format, applied
```
