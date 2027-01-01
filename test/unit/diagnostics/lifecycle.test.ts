import * as vscode from "vscode";
import { describe, expect, it } from "vitest";
import { computeDiagnostics } from "../../../src/diagnostics";
import { provideHaproxyCodeActions } from "../../../src/diagnostics/codeActions";
import { provideCompletionItems } from "../../../src/completion";
import { normalizeSchemaData } from "../../../src/schema/contract";
import { createDocument } from "../../helpers/document";
import { loadSchemaBundle } from "../../helpers/schema";
import { hoverMarkdown } from "../hover/helpers";
import { lifecycleText } from "../../../src/language/lifecycle";

const current = loadSchemaBundle("3.4");
const older = loadSchemaBundle("2.6");

function analyze(text: string, bundle = current) {
  const document = createDocument(text);
  const { schema, languageData } = bundle;
  const diagnostics = computeDiagnostics(document, schema, { languageData, unusedSymbols: false });
  const actions = provideHaproxyCodeActions({
    maxSymbolLines: 4000,
    document,
    schema,
    languageData,
    context: { diagnostics, triggerKind: 1, only: undefined },
  });
  return { diagnostics, actions, messages: diagnostics.map((d) => d.message).join("\n") };
}

describe("keyword lifecycle", () => {
  it("distinguishes confirmed requirements from historical observations and editions", () => {
    expect(analyze("global\n  tune.stick-counters 4", older).messages).toContain(
      "requires HAProxy 2.8",
    );
    expect(analyze("global\n  acme.scheduler on", older).messages).toContain(
      "First seen in the HAProxy 3.2 profile",
    );
    expect(analyze("global\n  module-load foo").messages).toContain("HAProxy Enterprise");
    expect(analyze("frontend f\n  http-request oidc-sso auth").messages).toContain(
      "HAProxy Enterprise",
    );
    expect(analyze("global\n  module-load foo", loadSchemaBundle("3.4r1")).messages).not.toContain(
      "available in HAProxy Enterprise",
    );
  });
  it("distinguishes Enterprise sections and filters from community keywords", async () => {
    expect(analyze("waf-profile secure").messages).toContain("HAProxy Enterprise");
    expect(hoverMarkdown("waf-profile secure", 0, 3, "3.4")).toContain("Enterprise");
    const { schema, languageData } = loadSchemaBundle("3.4r1");
    const items = await provideCompletionItems(
      createDocument("frontend f\n  filter "),
      new vscode.Position(1, 9),
      languageData,
      schema,
    );
    expect(items.find((item) => item.label === "waf")?.detail).toContain("Enterprise");
    expect(hoverMarkdown("frontend f\n  filter compression", 1, 5, "3.4")).toContain("Deprecated");
  });
  it("tracks the deprecation window and only reports one removal", () => {
    const line = "frontend f\n  bind-process 1";
    expect(analyze(line, older).messages).toContain("Deprecated since HAProxy 2.5");
    expect(analyze(line, older).messages).toContain("Scheduled for removal in HAProxy 2.7");
    const { diagnostics, messages } = analyze(line);
    expect(diagnostics.filter((d) => d.range.start.line === 1).map((d) => d.code)).toEqual([
      "removed-keyword",
    ]);
    expect(messages).toContain("Removed in HAProxy 2.7");
    expect(analyze("global\n  bind-process 1").messages).not.toContain("Removed in HAProxy");
  });
  it.each([
    ["defaults", "  clitimeout 5s # preserve", "clitimeout", "timeout client"],
    ["frontend f", "  bind :80 process 1", "process", "thread"],
    ["frontend f", "  http-request set-mark 42 if TRUE", "set-mark", "set-fc-mark"],
  ])("rewrites only the affected token in %s / %s", (section, line, old, replacement) => {
    const { actions } = analyze(section + "\n" + line);
    const action = actions.find(
      (a) => a.title === "Replace '" + old + "' with '" + replacement + "'",
    );
    const edit = (action?.edit as unknown as { edits: { range: vscode.Range; newText: string }[] })
      ?.edits[0];
    expect(edit?.newText).toBe(replacement);
    expect(line.slice(edit.range.start.character, edit.range.end.character)).toBe(old);
  });
  it("does not turn prose advice into an edit or confuse option values with removed options", () => {
    const { messages, actions } = analyze("frontend f\n  reqrep old new");
    expect(messages).toContain("replace-path");
    expect(actions.some((a) => a.title.startsWith("Replace"))).toBe(false);
    expect(analyze("frontend f\n  bind :80 name process").messages).not.toContain(
      "no longer supported",
    );
    expect(analyze("frontend f\n  http-request set-header X normalize-uri").messages).not.toContain(
      "is experimental",
    );
  });
  it("adds version and replacement information to hover", () => {
    expect(hoverMarkdown("defaults\n  clitimeout 1s", 1, 5, "3.4")).toContain("timeout client");
    expect(hoverMarkdown("global\n  shm-stats-file /tmp/file", 1, 5, "3.4")).toContain(
      "Stable since HAProxy 3.4",
    );
    expect(hoverMarkdown("frontend f\n  http-request set-mark 1", 1, 17, "3.4")).toContain(
      "set-fc-mark",
    );
  });
  it("marks deprecated completions and exposes experimental flag requirements", async () => {
    const line = "  http-request ";
    const items = await provideCompletionItems(
      createDocument("frontend f\n" + line),
      new vscode.Position(1, line.length),
      current.languageData,
      current.schema,
    );
    const deprecated = items.find((i) => i.label === "set-mark");
    expect(deprecated?.tags).toEqual([vscode.CompletionItemTag.Deprecated]);
    expect(deprecated?.detail).toContain("set-fc-mark");
    expect(items.find((i) => i.label === "normalize-uri")?.detail).toContain(
      "expose-experimental-directives",
    );
  });
  it("still reads earlier version packs without lifecycle metadata", () => {
    const legacy = { ...current, schema: structuredClone(current.schema) };
    delete legacy.schema.validation_rules.lifecycle;
    const { diagnostics, actions } = analyze(
      "frontend f\n  bind :80 ssl\n  bind :81 process\n  http-request set-mark 42\n  http-request set-header X hello",
      legacy,
    );
    expect(diagnostics.filter((d) => d.code === "removed-keyword")).toHaveLength(1);
    expect(diagnostics.some((d) => d.code === "deprecated-action")).toBe(true);
    expect(actions.some((a) => a.title.includes("thread"))).toBe(true);
    expect(analyze("global\n  tune.ssl.capture-cipherlist-size 10", legacy).messages).toContain(
      "deprecated",
    );
  });
  it("ignores stale ranges and actions with different syntax", () => {
    const text = "frontend f\n  http-request set-mark 42";
    const { diagnostics } = analyze(text);
    const stale = diagnostics.filter((d) => d.code === "deprecated-action");
    expect(stale).toHaveLength(1);
    for (const line of [
      "http-request deny",
      "http-request set-path foo",
      "some-keyword set-mark 42",
    ]) {
      const document = createDocument("frontend f\n  " + line);
      const actions = provideHaproxyCodeActions({
        ...current,
        document,
        maxSymbolLines: 4000,
        context: { diagnostics: stale, triggerKind: 1, only: undefined },
      });
      expect(actions.some((a) => a.title.startsWith("Replace"))).toBe(false);
    }
    const custom = { ...current, schema: structuredClone(current.schema) };
    delete custom.schema.validation_rules.lifecycle?.http_request_actions["set-mark"];
    expect(analyze(text, custom).messages).not.toContain("deprecated");
  });
  it("never applies a nested replacement to a different directive", () => {
    const stale = analyze("frontend f\n  bind :80 process 1").diagnostics.filter(
      (d) => d.code === "removed-keyword",
    );
    expect(stale).toHaveLength(1);
    const actions = provideHaproxyCodeActions({
      ...current,
      document: createDocument("frontend f\n  mode abc process 1"),
      maxSymbolLines: 4000,
      context: { diagnostics: stale, triggerKind: 1, only: undefined },
    });
    expect(actions.some((a) => a.title.includes("thread"))).toBe(false);
  });
  it("preserves section scope and avoids duplicate replacement advice", () => {
    expect(hoverMarkdown("global\n  bind-process 1", 1, 5, "3.4")).not.toContain("Removed");
    const { messages } = analyze("frontend f\n  block if TRUE");
    expect(messages.match(/http-request deny/g)).toHaveLength(1);
    expect(
      lifecycleText(older.schema, { enterprise_only: true, introduced_since: "2.8" }),
    ).toContain("Community 2.8");
  });
  it("handles sparse notes", () => {
    expect(lifecycleText(current.schema, undefined)).toBe("");
    expect(
      lifecycleText(current.schema, { enterprise_only: true, required_flags: ["flag"] }),
    ).toContain("Enterprise");
  });
  it.each([
    { removed_since: "yesterday" },
    { replacement: { keyword: "bad\nname", preserve_arguments: true } },
    { replacement: { keyword: "name" } },
  ])("rejects malformed or unsafe records %j", (bad) => {
    const schema = structuredClone(current.schema);
    schema.validation_rules.lifecycle = { keywords: { unsafe: bad as never } };
    expect(() => normalizeSchemaData(schema)).toThrow("validation_rules.lifecycle.keywords.unsafe");
  });
});
