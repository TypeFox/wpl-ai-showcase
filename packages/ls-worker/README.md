# ls-worker

The WPL language server bundled as a standalone worker so the Monaco editor in
`wpl-app` can run full WPL language support (diagnostics, completion) in the
browser.

It wraps the language services from `wpl-language`, wires them to a browser
message reader/writer, and esbuild bundles the result into a single ESM file
suitable for a Web Worker.

## Install

This package is part of the monorepo. From the repo root:

```bash
npm install
```

## Build

```bash
npm run build         # tsc -b, then esbuild bundle into out/
npm run build:clean   # clean first, then build
npm run clean         # remove out/ and build info
```

The build produces `out/main.js` (plus a source map). This is the file the app
loads as a worker.

## Working with it

The bundle is consumed by `wpl-app`, which copies it into its editor sources.
You normally do not run this package directly. When you change the language
(`wpl-language`) or this worker, rebuild the bundle so the app picks it up:

```bash
npm run build -w ls-worker
```

The app's `dev` and `build` scripts run `sync:ls-worker` automatically, which
builds this package and copies the bundle into the app before starting, so in
most cases you just run the app.
