---
status: accepted
---

# Simulate on a quantized grid at tick granularity; interpolate motion in the render layer

The sim runs on a **quantized fixed grid (~256×256)** where all actions and telemetry are reported at tick/cell granularity, and robots move exactly one cell per tick. The **visual layer interpolates** between tick states so motion looks continuous over the discrete model.

## Considered Options

A continuous-space physics model would render smoothly with no interpolation trick, but it makes pathing, collision, determinism, and telemetry all harder. Discrete-model + interpolated-render gives us honest, reproducible, cell-accurate simulation (which the AI reasons over) while still selling the polish the client-facing demo wants.

## Consequences

Telemetry and AI reasoning operate on the true discrete state, never the interpolated frames. One-cell-per-tick movement also keeps collision checks trivial (only the next cell matters) and interpolation smooth — see ADR-0008 for pathing.
