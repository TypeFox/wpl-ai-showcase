# `wpl-cli` — command-line interface for WPL

A small command-line entry point to the Warehouse Policy Language (WPL)
toolchain. It parses and validates `.wpl` policy files using the `wpl-language`
services and can emit a JavaScript stub from a policy's rules.

This package is part of the `warehouse-robotics-sim` monorepo. The language
itself lives in `packages/language` (`wpl-language`), this package only wraps it
with a `commander`-based CLI.

## Commands

Once the repo is built (see below), invoke the CLI via `bin/cli.js`:

```bash
node ./bin/cli.js                     # print usage and available commands
node ./bin/cli.js generate <file>     # validate a .wpl file and generate JS
```

### `generate <file>`

Loads the given `.wpl` file, runs full WPL validation, and — if there are no
validation errors — writes a `.js` file containing one `console.log` line per
policy rule (using each rule's `description`).

| Option | Description |
| --- | --- |
| `-d, --destination <dir>` | output directory (defaults to a `generated/` dir next to the source file) |

Behavior notes:

- The input file **must** use the `.wpl` extension, or the CLI exits with an error.
- If validation fails, the errors are printed (with line numbers) and no output
  is written — the CLI exits non-zero.

Example:

```bash
node ./bin/cli.js generate ./examples/my-policy.wpl -d ./out
```

## Working with this package

`bin/cli.js` runs the compiled output at `out/main.js`, so the TypeScript needs to be
built first. Keep in mind this package has no local build step, as it is compiled as part of
the monorepo's project-reference build from the repo root:

```bash
npm run build          # tsc -b (whole repo, from the repo root)
npm run build:core     # builds the core packages, including this one
```

Package scripts (run from `packages/cli` or with `-w wpl-cli`):

```bash
npm run clean          # remove out/ and *.tsbuildinfo
npm run build:clean    # clean, then build (build itself is a no-op here)
npm test               # no tests in this package
```
