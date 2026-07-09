---
status: superseded by ADR-0017
---

# Ship as an Electron app, not pure web

A browser-based 3D sim would be the obvious, easily-shareable choice — but the AI harness calls the Claude API directly, and running that from a web page means either exposing keys or burning tokens through a proxy, neither of which is acceptable for a client-facing demo. We ship an Electron app so the harness runs in a trusted local process (and for consistency with Slot 1, which is also native).

## Consequences

We lose "just send them a URL" shareability. If a good pattern for running the model from the web without burning tokens emerges later, we can revisit — but that is explicitly out of scope for the first PoC.
