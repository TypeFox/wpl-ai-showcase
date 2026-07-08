import {
  type DefaultSharedCoreModuleContext,
  type LangiumCoreServices,
  type LangiumSharedCoreServices,
  type Module,
  type PartialLangiumCoreServices,
  createDefaultCoreModule,
  createDefaultSharedCoreModule,
  inject,
} from "langium";
import {
  PolicyGeneratedModule,
  PolicyGeneratedSharedModule,
} from "./generated/module.js";

// the set of core Langium services for the policy language. Custom services
// (the hand-rolled type checker, validation) are layered in via PolicyModule in
// a later slice; for now the seam exists but adds nothing beyond the defaults.
export type PolicyServices = LangiumCoreServices;

/**
 * Project-specific service overrides for the policy language. Empty for the
 * scaffold — later slices register validation and the hand-rolled type checker
 * here.
 */
export const PolicyModule: Module<PolicyServices, PartialLangiumCoreServices> =
  {};

/** The assembled shared and language-specific Langium service containers. */
export interface PolicyServicesContainer {
  shared: LangiumSharedCoreServices;
  Policy: PolicyServices;
}

/**
 * Assemble the Langium services for the policy language by injecting the
 * generated modules over the Langium core defaults.
 *
 * @param context file-system context — use `EmptyFileSystem` in the browser /
 *   tests and `NodeFileSystem` when running on Node.
 * @returns the shared services and the policy language services.
 */
export function createPolicyServices(
  context: DefaultSharedCoreModuleContext,
): PolicyServicesContainer {
  const shared = inject(
    createDefaultSharedCoreModule(context),
    PolicyGeneratedSharedModule,
  );
  const Policy = inject(
    createDefaultCoreModule({ shared }),
    PolicyGeneratedModule,
    PolicyModule,
  );
  shared.ServiceRegistry.register(Policy);
  return { shared, Policy };
}
