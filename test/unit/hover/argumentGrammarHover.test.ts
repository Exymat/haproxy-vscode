import { describe, expect, it } from "vitest";

import { provideHover } from "../../../src/hover";
import { createDocument } from "../../helpers/document";
import { loadSchemaBundle } from "../../helpers/schema";
import { schemaWithGrammars } from "../../helpers/argumentGrammars";

const languageData = loadSchemaBundle("3.4").languageData;
const schema = schemaWithGrammars();

function hoverText(content: string, token: string) {
  const line = content.split("\n")[1];
  const hover = provideHover(
    createDocument(content),
    { line: 1, character: line.indexOf(token) } as never,
    languageData,
    schema,
  );
  if (hover?.contents && "value" in hover.contents) return hover.contents.value;
  return "";
}

describe("argument grammar hover", () => {
  it("explains the selected send branch and operand", () => {
    expect(hoverText("backend b\n    http-check send meth GET", "meth")).toContain("meth");
    expect(hoverText("backend b\n    http-check send hdr X meth", "meth")).toContain("hdr");
    expect(hoverText("backend b\n    http-check send uri /health", "uri")).toContain("Literal URI");
    expect(hoverText("backend b\n    http-check send uri-lf /health", "uri-lf")).toContain(
      "uri-lf",
    );
  });

  it("falls back when a declared grammar cannot be compiled", () => {
    const broken = schemaWithGrammars();
    const grammars = broken.validation_rules.argument_grammars;
    if (grammars) grammars["http-check send"] = undefined as never;
    const content = "backend b\n    http-check send meth GET";
    const line = content.split("\n")[1];
    expect(
      provideHover(
        createDocument(content),
        { line: 1, character: line.indexOf("meth") } as never,
        languageData,
        broken,
      ),
    ).toBeTruthy();
  });
});
