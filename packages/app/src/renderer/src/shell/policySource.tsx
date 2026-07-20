// the working-draft policy source, lifted out of the editor so it survives tab
// switches (the editor unmounts when the sim tab is active) and is reachable
// from the left panel's "ask the agent" input (48a.4). This is deliberately a
// separate concern from the harness WS seam (ADR-0017): the harness owns the
// wire, this owns the editor draft. The left-panel submit reads `policySource`
// here and passes it to `requestImprovement`; the editor seeds from it and
// reports every edit back up via `setPolicySource`.
import { createContext, useContext, useMemo, useState } from "react";
import { DEFAULT_POLICY } from "./defaultPolicy";

/** The shared working-draft policy source + its setter. */
export interface PolicySourceValue {
    /** The current WPL policy source (the editor's live text). */
    readonly policySource: string;
    /** Replace the working-draft source (called on every editor edit). */
    setPolicySource(next: string): void;
}

const PolicySourceContext = createContext<PolicySourceValue | null>(null);

/**
 * Provides the shared working-draft policy source to the renderer shell. Seeds
 * from {@link DEFAULT_POLICY}; the editor reports edits back through
 * `setPolicySource` and the left-panel submit reads the current value.
 */
export function PolicyProvider({
    children,
}: {
    readonly children: React.ReactNode;
}): React.JSX.Element {
    const [policySource, setPolicySource] = useState<string>(DEFAULT_POLICY);
    const value = useMemo<PolicySourceValue>(
        () => ({ policySource, setPolicySource }),
        [policySource],
    );
    return (
        <PolicySourceContext.Provider value={value}>
            {children}
        </PolicySourceContext.Provider>
    );
}

/**
 * Read the shared working-draft policy source. Throws if used outside a
 * {@link PolicyProvider} so a wiring mistake fails loudly.
 *
 * @returns the shared policy source + setter.
 */
export function usePolicySource(): PolicySourceValue {
    const value = useContext(PolicySourceContext);
    if (value === null) {
        throw new Error("usePolicySource must be used within a PolicyProvider");
    }
    return value;
}
