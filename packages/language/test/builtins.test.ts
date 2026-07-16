import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, test } from "vitest";
import { EmptyFileSystem, type LangiumDocument } from "langium";
import { expandToString as s } from "langium/generate";
import { parseHelper } from "langium/test";
import type { Diagnostic } from "vscode-languageserver-types";
import type { Policy } from "wpl-language";
import { builtins, createWplServices, isPolicy } from "wpl-language";

let services: ReturnType<typeof createWplServices>;
let parse: ReturnType<typeof parseHelper<Policy>>;
let document: LangiumDocument<Policy> | undefined;

beforeAll(async () => {
    services = createWplServices(EmptyFileSystem);
    const doParse = parseHelper<Policy>(services.Wpl);
    parse = (input: string) => doParse(input, { validation: true });

    // load the built-in library document so calls/types in user programs can
    // link against the `fn` and `type` declarations it provides
    await services.shared.workspace.WorkspaceManager.initializeWorkspace([]);
});

describe("Built-in library", () => {
    // the built-in string is compiled into the language services; a typo there
    // would silently break linking for every user program, so guard it directly
    test("built-in string parses and links cleanly", async () => {
        document = await parse(builtins);

        expect(
            checkDocumentValid(document) ||
                document?.diagnostics
                    ?.filter((d) => d.severity === 1)
                    ?.map(diagnosticToString)
                    ?.join("\n"),
        ).toHaveLength(0);

        // sanity check: it really is a library with declarations
        const policy = document.parseResult.value;
        expect(policy.isLibrary).toBe(true);
        expect(policy.funcDecls.length).toBeGreaterThan(0);
        expect(policy.typeDecls.map((t) => t.name)).toEqual(
            expect.arrayContaining([
                "Number",
                "Bool",
                "Target",
                "Item",
                "Order",
                "Void",
            ]),
        );
    });
});

describe("Example policy", () => {
    // the example warehouse policy exercises the whole built-in surface; it must
    // parse and link with no unresolved references or parser errors
    test("test.wpl parses and links against the built-ins", async () => {
        const example = readFileSync(
            fileURLToPath(new URL("../examples/test.wpl", import.meta.url)),
            "utf8",
        );

        document = await parse(example);

        expect(
            checkDocumentValid(document) ||
                document?.diagnostics
                    ?.filter((d) => d.severity === 1)
                    ?.map(diagnosticToString)
                    ?.join("\n"),
        ).toHaveLength(0);

        // the example is a rules file with the full set of rules
        const policy = document.parseResult.value;
        expect(policy.rules.map((r) => r.description)).toEqual([
            "recharge when low",
            "keep charging",
            "deliver claimed order",
            "store surplus item",
            "fetch item for order",
            "claim an order",
            "stock incoming deliveries",
            "idle top-up",
        ]);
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
