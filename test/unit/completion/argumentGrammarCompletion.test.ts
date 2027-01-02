import { describe, expect, it } from "vitest";

import { provideCompletionItems } from "../../../src/completion";
import { createDocument } from "../../helpers/document";
import { loadSchemaBundle } from "../../helpers/schema";
import { schemaWithGrammars } from "../../helpers/argumentGrammars";

const languageData = loadSchemaBundle("3.4").languageData;
const schema = schemaWithGrammars();

async function labels(content: string, line: number, character: number) {
  const items = await provideCompletionItems(
    createDocument(content),
    { line, character } as never,
    languageData,
    schema,
  );
  return items.map((item) => (typeof item.label === "string" ? item.label : item.label.label));
}

describe("argument grammar completion", () => {
  it("offers send introducers, methods and header assistance", async () => {
    const empty = "backend b\n    http-check send ";
    expect(await labels(empty, 1, empty.split("\n")[1].length)).toEqual(
      expect.arrayContaining(["meth", "uri", "hdr"]),
    );
    const partial = "backend b\n    http-check send me";
    expect(await labels(partial, 1, partial.split("\n")[1].length)).toContain("meth");
    const method = "backend b\n    http-check send meth ";
    expect(await labels(method, 1, method.split("\n")[1].length)).toEqual(
      expect.arrayContaining(["GET", "POST"]),
    );
    const header = "backend b\n    http-check send hdr ";
    expect(await labels(header, 1, header.split("\n")[1].length)).toContain("Host");
    const value = "backend b\n    http-check send hdr Host ";
    const valueLabels = await labels(value, 1, value.split("\n")[1].length);
    expect(valueLabels).not.toContain("hdr");
    const again = "backend b\n    http-check send hdr Host api.example.com ";
    expect(await labels(again, 1, again.split("\n")[1].length)).toContain("hdr");
  });

  it("does not offer a second matcher after expect status", async () => {
    const content = "backend b\n    http-check expect status ";
    const offered = await labels(content, 1, content.split("\n")[1].length);
    expect(offered).not.toContain("string");
  });

  it("offers expect modifier and match-method values", async () => {
    const ok = "backend b\n    http-check expect status 200 ok-status ";
    expect(await labels(ok, 1, ok.split("\n")[1].length)).toEqual(
      expect.arrayContaining(["L7OK", "L4OK"]),
    );
    const error = "backend b\n    http-check expect status 200 error-status ";
    expect(await labels(error, 1, error.split("\n")[1].length)).toEqual(
      expect.arrayContaining(["L7RSP", "L4CON"]),
    );
    const tout = "backend b\n    http-check expect status 200 tout-status ";
    expect(await labels(tout, 1, tout.split("\n")[1].length)).toEqual(
      expect.arrayContaining(["L7TOUT"]),
    );
    const method = "backend b\n    http-check expect hdr name -m ";
    expect(await labels(method, 1, method.split("\n")[1].length)).toEqual(
      expect.arrayContaining(["str", "reg"]),
    );
  });

  it("falls back when a declared grammar cannot be compiled", async () => {
    const broken = schemaWithGrammars();
    const grammars = broken.validation_rules.argument_grammars;
    if (grammars) grammars["http-check send"] = undefined as never;
    const content = "backend b\n    http-check send ";
    const items = await provideCompletionItems(
      createDocument(content),
      { line: 1, character: content.split("\n")[1].length } as never,
      languageData,
      broken,
    );
    expect(Array.isArray(items)).toBe(true);
  });
});
