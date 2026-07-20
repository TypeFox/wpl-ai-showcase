/**
 * Server-side policy apply pipeline (ADR-0024, ADR-0017).
 *
 * Owns the Langium services and turns DSL text into a compiled strategy artifact:
 * parse -> link -> validate (which runs the type checker) -> compile. The live
 * artifact is swapped by the caller only on full success, so a failed apply
 * leaves the running strategy untouched ("last-good stays live", ADR-0015). Only
 * DSL text in and diagnostics/artifact out cross this boundary; the compiled
 * artifact is server-internal and never put on the WS wire.
 */

import { EmptyFileSystem, URI, type LangiumDocument } from "langium";
import type { Diagnostic } from "vscode-languageserver-types";
import {
    compilePolicy,
    createWplServices,
    isPolicy,
    type IrPolicy,
    type Policy,
} from "wpl-language";
import { DEFAULT_POLICY_WPL } from "./default-policy.js";

/** A single diagnostic surfaced by a failed apply (message + 0-based position). */
export interface PolicyDiagnostic {
    readonly message: string;
    readonly line: number;
    readonly character: number;
    /** LSP severity (1 = error, 2 = warning, ...); undefined when unset. */
    readonly severity?: number;
}

/** The result of an apply attempt: a compiled strategy, or diagnostics. */
export type ApplyResult =
    | { readonly ok: true; readonly strategy: IrPolicy }
    | { readonly ok: false; readonly diagnostics: readonly PolicyDiagnostic[] };

/**
 * Compiles WPL policy text to a strategy artifact behind the Langium services.
 * A single instance is created per harness session; the services (and the loaded
 * builtin `@Library`) are reused across every apply so linking/validation stay
 * cheap. Each apply parses into a fresh, uniquely-named document so successive
 * applies never collide in the document store.
 */
export class PolicyCompiler {
    private readonly services: ReturnType<typeof createWplServices>;
    private ready: Promise<void> | undefined;
    private applyCounter = 0;

    constructor() {
        // no filesystem: policies arrive as in-memory text over the WS seam.
        this.services = createWplServices(EmptyFileSystem);
    }

    /** Initialize the workspace once so the builtin `@Library` is loaded. */
    private async ensureReady(): Promise<void> {
        if (this.ready === undefined) {
            this.ready =
                this.services.shared.workspace.WorkspaceManager.initializeWorkspace(
                    [],
                );
        }
        await this.ready;
    }

    /**
     * Parse, link, validate, and compile a policy. On success the caller installs
     * the returned strategy; on failure the diagnostics explain why and the
     * caller keeps its last-good strategy.
     *
     * @param dsl the WPL policy source text
     * @returns the compiled strategy, or the diagnostics that blocked it
     */
    async apply(dsl: string): Promise<ApplyResult> {
        await this.ensureReady();

        this.applyCounter += 1;
        const uri = URI.parse(`memory:///policy-${this.applyCounter}.wpl`);
        const shared = this.services.shared;
        const doc = shared.workspace.LangiumDocumentFactory.fromString<Policy>(
            dsl,
            uri,
        );
        shared.workspace.LangiumDocuments.addDocument(doc);
        try {
            // build to the validated state so both parser/linker errors and our
            // custom type-check diagnostics are populated.
            await shared.workspace.DocumentBuilder.build([doc], {
                validation: true,
            });

            const diagnostics = collectDiagnostics(doc);
            if (diagnostics.length > 0) {
                return { ok: false, diagnostics };
            }

            const root = doc.parseResult.value;
            if (!isPolicy(root) || root.isLibrary) {
                return {
                    ok: false,
                    diagnostics: [
                        {
                            message:
                                "Policy must be a rules document (not an @Library)",
                            line: 0,
                            character: 0,
                            severity: 1,
                        },
                    ],
                };
            }

            return { ok: true, strategy: compilePolicy(root) };
        } finally {
            // drop the document so the store does not grow per apply.
            shared.workspace.LangiumDocuments.deleteDocument(uri);
        }
    }
}

/**
 * Compile the shipped default policy to a strategy artifact. Loaded at startup so
 * the sim has behavior immediately; it must always compile cleanly (it doubles as
 * a golden regression), so a diagnostic here is a build-time bug, not user error.
 *
 * @returns the compiled default strategy
 * @throws Error if the shipped default fails to compile
 */
export async function compileDefaultPolicy(): Promise<IrPolicy> {
    const result = await new PolicyCompiler().apply(DEFAULT_POLICY_WPL);
    if (!result.ok) {
        const detail = result.diagnostics
            .map((d) => `${d.line}:${d.character} ${d.message}`)
            .join("; ");
        throw new Error(`shipped default policy failed to compile: ${detail}`);
    }
    return result.strategy;
}

/** Collect error-level diagnostics from a built document as flat records. */
function collectDiagnostics(doc: LangiumDocument): PolicyDiagnostic[] {
    // parser errors are not always mirrored into doc.diagnostics; include both.
    const out: PolicyDiagnostic[] = [];
    for (const err of doc.parseResult.parserErrors) {
        out.push({
            message: err.message,
            line: (err.token?.startLine ?? 1) - 1,
            character: (err.token?.startColumn ?? 1) - 1,
            severity: 1,
        });
    }
    for (const d of doc.diagnostics ?? []) {
        if (isError(d)) {
            out.push({
                message:
                    typeof d.message === "string" ? d.message : d.message.value,
                line: d.range.start.line,
                character: d.range.start.character,
                ...(d.severity === undefined ? {} : { severity: d.severity }),
            });
        }
    }
    return out;
}

/** @returns true when a diagnostic is error-severity (or unclassified). */
function isError(d: Diagnostic): boolean {
    // LSP severity 1 = Error; treat an unset severity as an error to be safe.
    return d.severity === undefined || d.severity === 1;
}
