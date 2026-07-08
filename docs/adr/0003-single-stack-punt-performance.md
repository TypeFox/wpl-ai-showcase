---
status: accepted
---

# One TypeScript stack; defer native/simulation performance work

The sim tick-loop could be pushed to a faster language (Zig was floated) if it turns out too slow, and the renderer could use any number of engines. We decided to keep everything in a single stack — Electron · React · TypeScript · Monaco · WebGPU 3D renderer — and **punt all performance work until it is a real, observed problem** rather than pre-optimizing across a language boundary.

## Consequences

The sim and renderer share one language and one build, which keeps the harness legible and staffable (a stated goal — the app itself is a showable artifact). If TypeScript tick performance bites at the target scale (~256×256 grid, 8 robots), we address it then, not now.
