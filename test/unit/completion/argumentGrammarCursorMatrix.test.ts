import { describe, expect, it } from "vitest";

import { provideCompletionItems } from "../../../src/completion";
import { provideHover } from "../../../src/hover";
import { provideSignatureHelp } from "../../../src/signatureHelp";
import { createDocument } from "../../helpers/document";
import { loadSchemaBundle } from "../../helpers/schema";
const bundle = loadSchemaBundle("3.4");
const languageData = bundle.languageData;
const schema = bundle.schema;

function lineOf(suffix: string): string {
  return `    http-check ${suffix}`;
}

async function labels(suffix: string, profile = schema, data = languageData) {
  const content = `backend b\n${lineOf(suffix.replace("|", ""))}`;
  const character = lineOf(suffix).indexOf("|");
  const items = await provideCompletionItems(
    createDocument(content),
    { line: 1, character } as never,
    data,
    profile,
  );
  return items.map((item) => (typeof item.label === "string" ? item.label : item.label.label));
}

async function completionItems(suffix: string) {
  const content = `backend b\n${lineOf(suffix.replace("|", ""))}`;
  const character = lineOf(suffix).indexOf("|");
  return provideCompletionItems(
    createDocument(content),
    { line: 1, character } as never,
    languageData,
    schema,
  );
}

function signature(suffix: string, profile = schema, data = languageData) {
  const content = `backend b\n${lineOf(suffix.replace("|", ""))}`;
  const character = lineOf(suffix).indexOf("|");
  return provideSignatureHelp(
    createDocument(content),
    { line: 1, character } as never,
    profile,
    data,
    4000,
  );
}

function hover(suffix: string, token: string, occurrence: "first" | "last" = "last") {
  const content = `backend b\n${lineOf(suffix)}`;
  const line = content.split("\n")[1];
  const character = occurrence === "first" ? line.indexOf(token) : line.lastIndexOf(token);
  const result = provideHover(
    createDocument(content),
    { line: 1, character } as never,
    languageData,
    schema,
  );
  return {
    text: result?.contents && "value" in result.contents ? result.contents.value : "",
    range: result?.range,
    start: character,
    end: character + token.length,
  };
}

describe("argument grammar cursor matrix", () => {
  it("only offers inversion on eligible matcher literals", async () => {
    expect(await labels("expect !|")).toEqual(expect.arrayContaining(["!status", "!string"]));
    expect(await labels("expect !st|")).not.toContain("!status-code");
    expect(await labels("expect !!st|")).toContain("!!status");
    expect(await labels("expect !mi|")).toEqual([]);
    expect(await labels("expect status 200 !|")).toEqual([]);
    expect(await labels("send !m|")).toEqual([]);
    const items = await completionItems("expect !!st|");
    const item = items.find((x) => x.label === "!!status");
    expect(item?.insertText).toBe("!!status");
    expect(item?.range).toMatchObject({
      start: { character: lineOf("expect ").length },
      end: { character: lineOf("expect !!st").length },
    });
  });
  it("offers send introducers, methods and header slots", async () => {
    expect(await labels("send |")).toEqual(
      expect.arrayContaining(["meth", "uri", "uri-lf", "ver", "hdr", "body", "body-lf", "comment"]),
    );
    expect(await labels("send me|")).toContain("meth");
    expect(await labels("send meth |")).toEqual(expect.arrayContaining(["GET", "HEAD", "POST"]));
    expect(await labels("send hdr |")).toEqual(expect.arrayContaining(["Host", "Accept"]));
    const waiting = await labels("send hdr Host |");
    expect(waiting).not.toContain("hdr");
    expect(waiting).not.toContain("meth");
    expect(await labels("send hdr Host api |")).toContain("hdr");
    expect(await labels("send hdr X meth |")).toContain("hdr");
    expect(await labels("send meth GET hdr Host |")).not.toContain("GET");
  });

  it("offers expect matchers, inversion and modifiers", async () => {
    const start = await labels("expect |");
    expect(start).toEqual(
      expect.arrayContaining([
        "status",
        "rstatus",
        "string",
        "rstring",
        "string-lf",
        "hdr",
        "fhdr",
        "!",
      ]),
    );
    expect(start).not.toContain("custom");
    expect(await labels("expect st|")).toEqual(
      expect.arrayContaining(["status", "string", "string-lf"]),
    );
    expect(await labels("expect st|")).not.toContain("rstatus");
    expect(await labels("expect !st|")).toContain("!status");
    const invertedItems = await completionItems("expect !st|");
    const invertedStatus = invertedItems.find((item) => item.label === "!status");
    expect(invertedStatus?.insertText).toBe("!status");
    expect(invertedStatus?.range).toMatchObject({
      start: { line: 1, character: lineOf("expect !st").indexOf("!") },
      end: { line: 1, character: lineOf("expect !st").indexOf("!") + 3 },
    });
    const inverted = await labels("expect ! |");
    expect(inverted).toEqual(expect.arrayContaining(["status", "string"]));
    expect(inverted).not.toContain("min-recv");
    expect(inverted).not.toContain("custom");
    expect(await labels("expect min-recv 1 |")).toEqual(
      expect.arrayContaining(["status", "min-recv"]),
    );
    expect(await labels("expect status |")).not.toContain("status");
    const afterStatus = await labels("expect status 200 |");
    expect(afterStatus).toContain("ok-status");
    expect(afterStatus).not.toContain("!");
    expect(afterStatus).not.toContain("string");
    expect(await labels("expect status 200 ok-status |")).toEqual(
      expect.arrayContaining(["L7OK", "L7OKC", "L6OK", "L4OK"]),
    );
    expect(await labels("expect hdr |")).toEqual(expect.arrayContaining(["name", "name-lf"]));
    expect(await labels("expect hdr name |")).toContain("-m");
    expect(await labels("expect hdr name -m |")).toEqual(
      expect.arrayContaining(["str", "beg", "end", "sub", "reg"]),
    );
    expect(await labels("expect hdr name-lf -m |")).not.toContain("reg");
    expect(await labels("expect hdr name X |")).toEqual(
      expect.arrayContaining(["value", "value-lf"]),
    );
    expect(await labels("expect hdr name X value |")).not.toContain("ok-status");
    expect(await labels("expect hdr name X value-lf -m |")).not.toContain("reg");
    expect(await labels("expect hdr name X value Y |")).toContain("ok-status");
    expect(await labels("expect hdr name X value Y |")).not.toContain("value");
    expect(await labels("expect status-code |")).not.toContain("status");
    expect(await labels("expect fhdr |")).toEqual(expect.arrayContaining(["name", "name-lf"]));
    expect(await labels("expect fhdr name |")).toContain("-m");
    expect(await labels("expect fhdr name-lf -m |")).not.toContain("reg");
    expect(await labels("expect fhdr name X |")).toEqual(
      expect.arrayContaining(["value", "value-lf"]),
    );
    expect(await labels("expect fhdr name X value Y |")).toContain("ok-status");
  });

  it("reports signature parameters and hover roles at incomplete positions", () => {
    const sendStart = signature("send |");
    expect(sendStart?.signatures[0]?.label.startsWith("http-check send")).toBe(true);
    expect(sendStart?.signatures[0]?.label).not.toContain("http-check send http-check");
    const sendHdr = signature("send hdr |");
    expect(sendHdr?.signatures[0]?.label).toContain("hdr");
    expect(sendHdr?.signatures[0]?.parameters).toHaveLength(2);
    expect(sendHdr?.activeParameter).toBe(0);
    expect(signature("send hdr Ho|st api")?.activeParameter).toBe(0);
    expect(signature("send hdr Host |")?.activeParameter).toBe(1);
    expect(signature("send meth GET hdr Host |")?.signatures[0]?.label).toContain("hdr");
    expect(signature("send meth GET hdr Host |")?.activeParameter).toBe(1);
    expect(signature("send hdr A a hdr B |")?.activeParameter).toBe(1);
    expect(signature("send hdr A a hdr B b|")?.activeParameter).toBe(1);
    expect(signature("expect status |")?.activeParameter).toBe(0);
    expect(signature("expect status 200 ok-status |")?.signatures[0]?.label).toContain("ok-status");
    expect(signature("expect hdr name X value |")?.signatures[0]?.label).toContain("hdr");
    expect(signature("expect hdr name X value -m |")?.signatures[0]?.label).toContain("value");
    expect(signature("expect status-code |")?.signatures[0]?.label).toContain("status-code");
    const host = hover("send hdr Host", "Host");
    expect(host.text).toContain("Header name");
    expect(host.range?.start.character).toBe(host.start);
    expect(host.range?.end.character).toBe(host.end);
    const accept = hover("send hdr Host api hdr Accept", "Accept");
    expect(accept.text).toContain("Header name");
    expect(accept.range?.start.character).toBe(accept.start);
    expect(hover("send hdr Host api", "api").text).toContain("Header value");
    expect(hover("expect string status", "status").text).toContain("Literal string data");
    expect(hover("send uri /health", "/health").text).toContain("Literal URI");
    expect(hover("send uri-lf /health", "/health").text).toContain("Log-format value");
    expect(hover("expect rstatus 2..", "2..").text).toContain("Regex pattern");
  });
});
