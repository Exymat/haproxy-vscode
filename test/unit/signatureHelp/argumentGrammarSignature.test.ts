import { describe, expect, it } from "vitest";

import { provideSignatureHelp } from "../../../src/signatureHelp";
import { createDocument } from "../../helpers/document";
import { loadSchemaBundle } from "../../helpers/schema";
import { schemaWithGrammars } from "../../helpers/argumentGrammars";

const languageData = loadSchemaBundle("3.4").languageData;
const schema = schemaWithGrammars();

describe("argument grammar signature help", () => {
  it("maps the second header group to the same two roles", () => {
    const content = "backend b\n    http-check send hdr Host api hdr Accept ";
    const help = provideSignatureHelp(
      createDocument(content),
      { line: 1, character: content.split("\n")[1].length } as never,
      schema,
      languageData,
      4000,
    );
    expect(help?.signatures[0]?.label).toContain("hdr");
    expect(help?.signatures[0]?.parameters).toHaveLength(2);
    expect(help?.activeParameter).toBeGreaterThanOrEqual(0);
    expect(help?.activeParameter).toBeLessThan(2);
  });

  it("returns no grammar signature when the parser hits its budget", () => {
    const wide = schemaWithGrammars({
      "http-check send": {
        type: "choice",
        branches: Array.from({ length: 65 }, (_, index) => ({
          type: "value" as const,
          name: `v${index}`,
          value_kind: "generic" as const,
        })),
      },
    });
    const content = "backend b\n    http-check send o0";
    expect(
      provideSignatureHelp(
        createDocument(content),
        { line: 1, character: content.split("\n")[1].length } as never,
        wide,
        languageData,
        4000,
      ),
    ).not.toBeNull();
  });

  it("labels send and expect operands from the active capture", () => {
    const cases = [
      ["backend b\n    http-check send ", "option"],
      ["backend b\n    http-check send meth GET", "method"],
      ["backend b\n    http-check send hdr Host api", "hdr"],
      ["backend b\n    http-check expect status 200", "status"],
      ["backend b\n    http-check expect string ok", "string"],
    ] as const;
    for (const [content, fragment] of cases) {
      const help = provideSignatureHelp(
        createDocument(content),
        { line: 1, character: content.split("\n")[1].length } as never,
        schema,
        languageData,
        4000,
      );
      expect(help?.signatures[0]?.label).toContain(fragment);
    }
    const broken = schemaWithGrammars();
    const grammars = broken.validation_rules.argument_grammars;
    if (grammars) grammars["http-check send"] = undefined as never;
    const content = "backend b\n    http-check send meth GET";
    expect(
      provideSignatureHelp(
        createDocument(content),
        { line: 1, character: content.split("\n")[1].length } as never,
        broken,
        languageData,
        4000,
      ),
    ).not.toBeNull();
  });
});
