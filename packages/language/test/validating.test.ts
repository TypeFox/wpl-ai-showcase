import { EmptyFileSystem, type LangiumDocument } from "langium";
import { parseHelper } from "langium/test";
import { beforeAll, describe, expect, test } from "vitest";
import type { Diagnostic } from "vscode-languageserver-types";
import type { Policy } from "wpl-language";
import { createWplServices } from "wpl-language";

let services: ReturnType<typeof createWplServices>;
let parse: ReturnType<typeof parseHelper<Policy>>;

beforeAll(async () => {
    services = createWplServices(EmptyFileSystem);
    const doParse = parseHelper<Policy>(services.Wpl);
    parse = (input: string) => doParse(input, { validation: true });

    // load the built-in library so primitive type references (e.g. `Number`)
    // resolve against the `type` declarations it provides
    await services.shared.workspace.WorkspaceManager.initializeWorkspace([]);
});

function getDiagnosticMessages(doc: LangiumDocument<Policy>): string[] {
    const diagnostics = doc.diagnostics ?? [];
    const messages = [];
    for (const d of diagnostics) {
        messages.push(diagnosticToString(d));
    }
    return messages;
}

describe("Validating", () => {
    test("check no errors", async () => {
        const doc = await parse(
            `
            rule "Langium" when true {
                let x: Number = 1
            }

            default {
                done // noop
            }
        `,
            { validation: true },
        );

        const messages = getDiagnosticMessages(doc);
        expect(messages).toEqual([]);
    });
});

/**
 * Convert a diagnostic to its string version
 * Focuses on severity, and code
 */
function diagnosticToString(d: Diagnostic) {
    return `[${d.severity}, ${d.data ?? 0}}]: ${d.message}`;
}
