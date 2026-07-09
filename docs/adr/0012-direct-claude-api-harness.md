---
status: accepted
---

# Build the agent as a purpose-built loop calling the Claude API directly — not ACP, not an off-the-shelf SDK

The AI harness is a **purpose-built agent loop calling the Claude API directly**, deliberately **not** ACP and **not** an off-the-shelf agent SDK. The tool surface is small and sim-specific: `getTelemetrySummary`, `queryTelemetry(kind, args)`, `readPolicy`, `writePolicy`, `getDiagnostics` (queries the Langium language server for real LSP diagnostics), `applyAndRestart`, `getDocumentation`. The plan step uses the latest Opus-tier Claude, because reasoning quality *is* the demo.

## Considered Options

An off-the-shelf SDK or ACP integration would be less code to write. But a small, hand-built harness is itself a **showable artifact** — on-thesis for a "domain-specific AI" showcase — and gives us exact control over the tool surface and the fixed workflow (ADR-0013). The savings from a framework don't justify surrendering that legibility and control.

## Consequences

We own the loop, retries, and prompt assembly. The tool surface is intentionally minimal and sim-specific — notably it excludes the reseed control (ADR-0011). Because it is direct-API, it must run in a trusted local process (ADR-0002, now the harness server of ADR-0017).
