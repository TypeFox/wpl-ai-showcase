import { beforeAll, describe, expect, test } from "vitest";
import { EmptyFileSystem, type LangiumDocument } from "langium";
import { expandToString as s } from "langium/generate";
import { parseHelper } from "langium/test";
import type { Diagnostic } from "vscode-languageserver-types";
import type { Policy } from "wpl-language";
import { createWplServices, isPolicy } from "wpl-language";

let services: ReturnType<typeof createWplServices>;
let parse: ReturnType<typeof parseHelper<Policy>>;
let document: LangiumDocument<Policy> | undefined;

beforeAll(async () => {
    services = createWplServices(EmptyFileSystem);
    const doParse = parseHelper<Policy>(services.Wpl);
    parse = (input: string) => doParse(input, { validation: true });

    // load the built-in library so primitive type references (e.g. `Number`)
    // resolve against the `type` declarations it provides
    await services.shared.workspace.WorkspaceManager.initializeWorkspace([]);
});

describe("Validating", () => {
    test("check no errors", async () => {
        document = await parse(`
            rule "Langium" when true {
                let x: Number = 1
            }
        `);

        expect(
            // here we first check for validity of the parsed document object by means of the reusable function
            //  'checkDocumentValid()' to sort out (critical) typos first,
            // and then evaluate the diagnostics by converting them into human readable strings;
            // note that 'toHaveLength()' works for arrays and strings alike ;-)
            checkDocumentValid(document) ||
                document?.diagnostics?.map(diagnosticToString)?.join("\n"),
        ).toHaveLength(0);
    });
});

function checkDocumentValid(document: LangiumDocument): string | undefined {
    return (
        (document.parseResult.parserErrors.length &&
            s`
        Parser errors:
          ${document.parseResult.parserErrors.map((e) => e.message).join("\n  ")}
    `) ||
        (document.parseResult.value === undefined &&
            `ParseResult is 'undefined'.`) ||
        (!isPolicy(document.parseResult.value) &&
            `Root AST object is a ${document.parseResult.value.$type}, expected a 'Policy'.`) ||
        undefined
    );
}

function diagnosticToString(d: Diagnostic) {
    return `[${d.range.start.line}:${d.range.start.character}..${d.range.end.line}:${d.range.end.character}]: ${d.message}`;
}
