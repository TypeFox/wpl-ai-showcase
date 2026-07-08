import { describe, test, expect, beforeAll } from "vitest";
import { EmptyFileSystem, type LangiumDocument } from "langium";
import { parseHelper } from "langium/test";
import { createPolicyServices } from "../src/language/policy-module";
import type { Model } from "../src/language/generated/ast";

// exercise the wired-up Langium toolchain: the generated parser assembled over
// the core services should parse the stub grammar into a typed AST.
let parse: (input: string) => Promise<LangiumDocument<Model>>;

beforeAll(() => {
  const services = createPolicyServices(EmptyFileSystem);
  parse = parseHelper<Model>(services.Policy);
});

describe("policy language toolchain", () => {
  test("parses a single rule with no errors", async () => {
    const document = await parse("rule survive:");
    expect(document.parseResult.lexerErrors).toHaveLength(0);
    expect(document.parseResult.parserErrors).toHaveLength(0);
    const model = document.parseResult.value;
    expect(model.rules).toHaveLength(1);
    expect(model.rules[0].name).toBe("survive");
  });

  test("parses multiple rules into the model", async () => {
    const document = await parse("rule survive:\nrule fulfill:");
    expect(document.parseResult.parserErrors).toHaveLength(0);
    expect(document.parseResult.value.rules).toHaveLength(2);
    expect(document.parseResult.value.rules.map((r) => r.name)).toEqual([
      "survive",
      "fulfill",
    ]);
  });

  test("ignores comments via the hidden terminals", async () => {
    const document = await parse("// a comment\nrule survive:");
    expect(document.parseResult.parserErrors).toHaveLength(0);
    expect(document.parseResult.value.rules).toHaveLength(1);
  });

  test("reports a parser error on malformed input", async () => {
    const document = await parse("rule");
    expect(document.parseResult.parserErrors.length).toBeGreaterThan(0);
  });
});
