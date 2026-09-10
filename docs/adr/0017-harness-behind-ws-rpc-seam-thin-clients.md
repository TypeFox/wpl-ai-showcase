---
status: accepted
supersedes: ADR-0002
---

# Harness runs behind a WebSocket/JSON-RPC seam; web and Electron are both thin clients

The harness core (the Claude API loop and the ADR-0012 tool surface) is carved into
its own package that depends on nothing from Electron, `preload`, or the DOM. Its
**only** public interface is a local server. The client — whether a browser tab or
the Electron renderer — reaches it exclusively over a WebSocket carrying a small,
fixed **JSON-RPC-like** surface: coarse session/control verbs (`startRun`, `stopRun`,
`getState`, a `subscribe`/event stream for telemetry and sim-state pushes). Because the
method set is coarse and stable, the client never needs new endpoints as the harness
evolves.

This supersedes **ADR-0002** (Electron, not pure web). That decision rested on the
premise that a web app couldn't safely hold the Claude API key. Under this design the
key lives in the local server regardless of shell, so the premise no longer holds: the
shell is a **presentation choice**, not a capability one. We ship **two thin client
apps against one server** — a web front-end and an Electron app — so we can present
whichever fits a given audience (some clients want a web app, some want a local app).

## Considered Options

- **Two transports (WebSocket for web, Electron IPC for the renderer).** Rejected: it
  builds and tests the client edge twice and lets the Electron client silently diverge
  from the web client. The IPC latency it saves is invisible for a tick-based sim.
- **Remote the seven ADR-0012 tools over the wire.** Rejected: the AI tool surface stays
  **server-internal** inside the harness loop. The client never calls `writePolicy`; it
  calls `startRun`, and the harness calls the tools. This keeps the fixed workflow
  (ADR-0013) authoritative on the server and keeps the RPC surface small.

## Consequences

- The harness package imports nothing Electron/DOM. The renderer's only path to it is the
  WebSocket client — **no `window.electron.harness.*` shortcut, ever**, even though
  Electron would allow it.
- **Electron uses the identical WebSocket client.** The main process spawns the harness
  server as a `localhost` sidecar and hands the port to the renderer, which connects to
  `ws://localhost:PORT` exactly as the browser does. The only per-target differences are
  who launched the server and how the page was loaded.
- ADR-0012's "must run in a trusted local process" still holds — that process is now this
  server. The web target is unblocked but its polish is scheduled per-audience (world "A,
  don't exclude B": we build the capability now, present the second target on demand).
