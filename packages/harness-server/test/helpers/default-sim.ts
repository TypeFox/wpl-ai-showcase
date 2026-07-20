import { compileDefaultPolicy } from "../../src/apply.js";
import { GridSim, type GridSimOptions } from "../../src/sim.js";

// the compiled default policy is identical every run, so compile it once and
// reuse the artifact across every test that installs it (keeps the suite fast).
let cached: Awaited<ReturnType<typeof compileDefaultPolicy>> | undefined;

/**
 * Build a {@link GridSim} with the shipped default policy already installed, the
 * golden-regression harness for the behavior tests. GridSim itself stays
 * DSL-agnostic (ADR-0017); the strategy is compiled and injected here so the
 * emergent fulfillment/put-away/charging behavior the old built-in ladder
 * produced can be asserted against the compiled default instead.
 *
 * @param options the same options accepted by the GridSim constructor
 * @returns a stepped-ready sim driven by the default strategy
 */
export async function makeDefaultSim(
    options: GridSimOptions = {},
): Promise<GridSim> {
    if (cached === undefined) {
        cached = await compileDefaultPolicy();
    }
    const sim = new GridSim(options);
    sim.setStrategy(cached);
    return sim;
}
