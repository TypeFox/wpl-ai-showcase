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

    test("check call with correct return type", async () => {
        // freeChargerCount(): Number — its return type must satisfy the annotation
        const doc = await parse(
            `
            rule "Langium" when true {
                let x: Number = freeChargerCount()
            }

            default {
                done
            }
        `,
            { validation: true },
        );

        const messages = getDiagnosticMessages(doc);
        expect(messages).toEqual([]);
    });

    test("check call return type mismatch is reported", async () => {
        // freeChargerCount(): Number cannot satisfy a Bool annotation
        const doc = await parse(
            `
            rule "Langium" when true {
                let x: Bool = freeChargerCount()
            }

            default {
                done
            }
        `,
            { validation: true },
        );

        const messages = getDiagnosticMessages(doc);
        expect(messages.length).toBeGreaterThan(0);
        expect(messages.some((m) => m.includes("Type Error on LetDecl"))).toBe(
            true,
        );
    });

    test("check call arity mismatch is reported", async () => {
        // distanceTo(t: Target): Number expects one argument, not zero
        const doc = await parse(
            `
            rule "Langium" when true {
                let x: Number = distanceTo()
            }

            default {
                done
            }
        `,
            { validation: true },
        );

        const messages = getDiagnosticMessages(doc);
        expect(messages.some((m) => m.includes("expects 1 argument"))).toBe(
            true,
        );
    });

    test("check ref resolves to its declared type", async () => {
        // y references x (Number); the declared types agree
        const doc = await parse(
            `
            rule "Langium" when true {
                let x: Number = 1
                let y: Number = x
            }

            default {
                done
            }
        `,
            { validation: true },
        );

        const messages = getDiagnosticMessages(doc);
        expect(messages).toEqual([]);
    });

    test("check ref type mismatch is reported", async () => {
        // x is a Number, so it cannot satisfy a Bool annotation
        const doc = await parse(
            `
            rule "Langium" when true {
                let x: Number = 1
                let y: Bool = x
            }

            default {
                done
            }
        `,
            { validation: true },
        );

        const messages = getDiagnosticMessages(doc);
        expect(messages.some((m) => m.includes("Type Error on LetDecl"))).toBe(
            true,
        );
    });

    test("check non-boolean rule guard is reported", async () => {
        // a rule guard must be a boolean condition, not a number
        const doc = await parse(
            `
            rule "Langium" when 1 + 2 {
                done
            }

            default {
                done
            }
        `,
            { validation: true },
        );

        const messages = getDiagnosticMessages(doc);
        expect(messages.some((m) => m.includes("Type Error on Rule"))).toBe(
            true,
        );
    });

    test("check non-boolean branch condition is reported", async () => {
        // an `if` condition must be boolean
        const doc = await parse(
            `
            rule "Langium" when true {
                if (1 + 2) {
                    done
                }
            }

            default {
                done
            }
        `,
            { validation: true },
        );

        const messages = getDiagnosticMessages(doc);
        expect(messages.some((m) => m.includes("Type Error on Branch"))).toBe(
            true,
        );
    });

    test("check non-boolean elseif condition is reported", async () => {
        // an `elseif` condition must be boolean
        const doc = await parse(
            `
            rule "Langium" when true {
                if (true) {
                    done
                } elseif (42) {
                    done
                }
            }

            default {
                done
            }
        `,
            { validation: true },
        );

        const messages = getDiagnosticMessages(doc);
        expect(messages.some((m) => m.includes("Type Error on ElseIf"))).toBe(
            true,
        );
    });

    test("check well-typed branch/elseif/else chain has no errors", async () => {
        const doc = await parse(
            `
            rule "Langium" when true {
                if (true) {
                    done
                } elseif (false) {
                    done
                } else {
                    done
                }
            }

            default {
                done
            }
        `,
            { validation: true },
        );

        const messages = getDiagnosticMessages(doc);
        expect(messages).toEqual([]);
    });

    test("check match on non-Maybe is reported", async () => {
        // freeChargerCount(): Number is not a Maybe, so it can't be matched
        const doc = await parse(
            `
            rule "Langium" when true {
                match freeChargerCount() {
                    none => { done }
                    value(x: Number) => { done }
                }
            }

            default {
                done
            }
        `,
            { validation: true },
        );

        const messages = getDiagnosticMessages(doc);
        expect(messages.some((m) => m.includes("Type Error on Match"))).toBe(
            true,
        );
    });

    test("check match value param type mismatch is reported", async () => {
        // nearestCharger(): Maybe<Target> unwraps to Target, not Number
        const doc = await parse(
            `
            rule "Langium" when true {
                match nearestCharger() {
                    none => { done }
                    value(x: Number) => { done }
                }
            }

            default {
                done
            }
        `,
            { validation: true },
        );

        const messages = getDiagnosticMessages(doc);
        expect(messages.some((m) => m.includes("Type Error on Match"))).toBe(
            true,
        );
    });

    test("check well-typed match has no errors", async () => {
        // nearestCharger(): Maybe<Target> unwraps to Target
        const doc = await parse(
            `
            rule "Langium" when true {
                match nearestCharger() {
                    none => { done }
                    value(x: Target) => { done }
                }
            }

            default {
                done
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
