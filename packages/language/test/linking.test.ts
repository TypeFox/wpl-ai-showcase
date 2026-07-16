import { afterEach, beforeAll, describe, expect, test } from "vitest";
import { EmptyFileSystem, type LangiumDocument } from "langium";
import { expandToString as s } from "langium/generate";
import { clearDocuments, parseHelper } from "langium/test";
import type { Policy } from "wpl-language";
import { createWplServices, isPolicy } from "wpl-language";

let services: ReturnType<typeof createWplServices>;
let parse: ReturnType<typeof parseHelper<Policy>>;
let document: LangiumDocument<Policy> | undefined;

beforeAll(async () => {
    services = createWplServices(EmptyFileSystem);
    parse = parseHelper<Policy>(services.Wpl);

    // activate the following if your linking test requires elements from a built-in library, for example
    // await services.shared.workspace.WorkspaceManager.initializeWorkspace([]);
});

afterEach(async () => {
    if (document) {
        clearDocuments(services.shared, [document]);
    }
});

describe("Linking tests", () => {
    // TODO There is no rule linking, change this still
    test("linking of rules", async () => {
        document = await parse(`
            rule "Langium" when true {}

            default {
                done // noop
            }
        `);

        expect(
            // here we first check for validity of the parsed document object by means of the reusable function
            //  'checkDocumentValid()' to sort out (critical) typos first,
            // and then evaluate the cross references we're interested in by checking
            //  the referenced AST element as well as for a potential error message;
            checkDocumentValid(document) ||
                document.parseResult.value.rules
                    .map((r) => r.description)
                    .join("\n"),
        ).toBe(s`
            Langium
        `);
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
