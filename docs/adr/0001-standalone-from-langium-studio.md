---
status: accepted
---

# Slot 2 is a standalone app, not a shared codebase with Slot 1 (Langium Studio)

The warehouse sim (Slot 2) is narratively "what you build *after* the Langium Workbench (Slot 1)," which invites the assumption that the two apps share code. We decided they do **not**: Slot 2 is entirely separate. The *pattern* rhymes (app-owns-workflow / agent-owns-reasoning), but implementations are independent. The only possible future share is the workflow-activity visual component, which is speculative and deferred.

## Consequences

Do not reach for or build against Slot 1 internals here. The through-line ("Slot 1 builds Slot 2") is a story told by *authoring* the policy DSL in the workbench, not by linking libraries.
