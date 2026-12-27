import { describe, expect, it } from "vitest";
import * as vscode from "vscode";

import { provideDuplicateServerCodeActions } from "../../../src/diagnostics/duplicateServerCodeAction";
import { makeDiagnostic } from "../../../src/diagnostics/diagnosticUtils";
import { DUPLICATE_SERVER_CODE } from "../../../src/diagnostics/versioned/duplicateServers";
import { createDocument } from "../../helpers/document";
import { tokenizeLine } from "../../../src/parser";

interface RecordedEdit {
  uri: { toString(): string };
  range: vscode.Range;
  newText: string;
}

function diagnosticFor(
  document: ReturnType<typeof createDocument>,
  line: number,
): vscode.Diagnostic {
  const tokens = tokenizeLine(document.lineAt(line).text);
  const name = tokens[1];
  if (!name) {
    throw new Error(`missing server name on line ${line}`);
  }
  return makeDiagnostic(
    new vscode.Range(line, name.start, line, name.end),
    `Another server named '${name.text}' was already defined.`,
    vscode.DiagnosticSeverity.Error,
    DUPLICATE_SERVER_CODE,
  );
}

function actionsFor(document: ReturnType<typeof createDocument>, diagnostics: vscode.Diagnostic[]) {
  return provideDuplicateServerCodeActions(document, {
    diagnostics,
    only: undefined,
    triggerKind: 1,
  });
}

function recordedEdits(action: vscode.CodeAction | undefined): RecordedEdit[] {
  return (action?.edit as unknown as { edits: RecordedEdit[] } | undefined)?.edits ?? [];
}

function applyEdits(content: string, edits: RecordedEdit[]): string {
  const lines = content.split("\n");
  const sorted = [...edits].sort((left, right) => {
    if (left.range.start.line !== right.range.start.line) {
      return right.range.start.line - left.range.start.line;
    }
    return right.range.start.character - left.range.start.character;
  });
  for (const edit of sorted) {
    const startLine = edit.range.start.line;
    const endLine = edit.range.end.line;
    const startText = lines[startLine] ?? "";
    const endText = lines[endLine] ?? "";
    const replacement =
      startText.slice(0, edit.range.start.character) +
      edit.newText +
      endText.slice(edit.range.end.character);
    lines.splice(startLine, endLine - startLine + 1, ...replacement.split("\n"));
  }
  return lines.join("\n");
}

function actionByTitle(actions: vscode.CodeAction[], title: string): vscode.CodeAction | undefined {
  return actions.find((action) => action.title === title);
}

describe("duplicate server quick fix", () => {
  it("renames a later s1 to s2 and leaves use-server unchanged", () => {
    const content = [
      "backend web",
      "    server s1 127.0.0.1:80",
      "    server s1 127.0.0.1:81",
      "    use-server s1 if TRUE",
    ].join("\n");
    const document = createDocument(content);
    const actions = actionsFor(document, [diagnosticFor(document, 2)]);
    const rename = actionByTitle(actions, "Rename server 's1' to 's2'");

    expect(rename?.isPreferred).toBe(true);
    expect(applyEdits(content, recordedEdits(rename))).toBe(
      [
        "backend web",
        "    server s1 127.0.0.1:80",
        "    server s2 127.0.0.1:81",
        "    use-server s1 if TRUE",
      ].join("\n"),
    );
    expect(actionByTitle(actions, "Delete duplicate server line")).toBeUndefined();
  });

  it("skips a taken s2 and uses s3", () => {
    const content = [
      "backend web",
      "    server s1 127.0.0.1:80",
      "    server s2 127.0.0.1:81",
      "    server s1 127.0.0.1:82",
    ].join("\n");
    const document = createDocument(content);
    const actions = actionsFor(document, [diagnosticFor(document, 3)]);

    expect(actionByTitle(actions, "Rename server 's1' to 's3'")).toBeDefined();
  });

  it("appends _2 when the name has no trailing digits", () => {
    const content = [
      "backend web",
      "    server web 127.0.0.1:80",
      "    server web 127.0.0.1:81",
    ].join("\n");
    const document = createDocument(content);
    const actions = actionsFor(document, [diagnosticFor(document, 2)]);
    const rename = actionByTitle(actions, "Rename server 'web' to 'web_2'");

    expect(applyEdits(content, recordedEdits(rename))).toContain("server web_2 127.0.0.1:81");
  });

  it("keeps zero-padding when incrementing", () => {
    const content = [
      "backend web",
      "    server s01 127.0.0.1:80",
      "    server s01 127.0.0.1:81",
    ].join("\n");
    const document = createDocument(content);
    const actions = actionsFor(document, [diagnosticFor(document, 2)]);

    expect(actionByTitle(actions, "Rename server 's01' to 's02'")).toBeDefined();
  });

  it("increments suffixes without rounding beyond the safe integer range", () => {
    const document = createDocument(
      "backend web\n    server s9007199254740993 127.0.0.1:80\n    server s9007199254740993 127.0.0.1:81",
    );
    const actions = actionsFor(document, [diagnosticFor(document, 2)]);
    expect(
      actionByTitle(actions, "Rename server 's9007199254740993' to 's9007199254740994'"),
    ).toBeDefined();
  });

  it("renames the later line when the lightbulb is on the first definition", () => {
    const content = [
      "backend web",
      "    server s1 127.0.0.1:80",
      "    server s1 127.0.0.1:81",
    ].join("\n");
    const document = createDocument(content);
    const actions = actionsFor(document, [diagnosticFor(document, 1)]);
    const rename = actionByTitle(actions, "Rename later server 's1' to 's2'");

    expect(rename?.isPreferred).toBe(true);
    expect(applyEdits(content, recordedEdits(rename))).toBe(
      ["backend web", "    server s1 127.0.0.1:80", "    server s2 127.0.0.1:81"].join("\n"),
    );
    expect(actionByTitle(actions, "Delete duplicate server line")).toBeUndefined();
  });

  it("offers to rename every later copy when three servers share a name", () => {
    const content = [
      "backend web",
      "    server s1 127.0.0.1:80",
      "    server s1 127.0.0.1:81",
      "    server s1 127.0.0.1:82",
    ].join("\n");
    const document = createDocument(content);
    const actions = actionsFor(document, [diagnosticFor(document, 1)]);
    const renameAll = actionByTitle(actions, "Rename later servers named 's1'");

    expect(renameAll).toBeDefined();
    expect(applyEdits(content, recordedEdits(renameAll))).toBe(
      [
        "backend web",
        "    server s1 127.0.0.1:80",
        "    server s2 127.0.0.1:81",
        "    server s3 127.0.0.1:82",
      ].join("\n"),
    );
  });

  it("deletes a later line whose tokens match the first definition", () => {
    const content = [
      "backend web",
      "    server s1 127.0.0.1:80 check",
      "    server s1 127.0.0.1:80 check",
    ].join("\n");
    const document = createDocument(content);
    const actions = actionsFor(document, [diagnosticFor(document, 2)]);
    const deleteAction = actionByTitle(actions, "Delete duplicate server line");

    expect(deleteAction?.isPreferred).toBe(true);
    expect(actionByTitle(actions, "Rename server 's1' to 's2'")?.isPreferred).toBe(false);
    expect(applyEdits(content, recordedEdits(deleteAction))).toBe(
      ["backend web", "    server s1 127.0.0.1:80 check"].join("\n"),
    );
  });

  it("ignores the same server name in another backend", () => {
    const content = [
      "backend web",
      "    server s1 127.0.0.1:80",
      "backend api",
      "    server s1 127.0.0.1:81",
      "    server s1 127.0.0.1:82",
    ].join("\n");
    const document = createDocument(content);
    const actions = actionsFor(document, [diagnosticFor(document, 4)]);
    const rename = actionByTitle(actions, "Rename server 's1' to 's2'");

    expect(applyEdits(content, recordedEdits(rename))).toBe(
      [
        "backend web",
        "    server s1 127.0.0.1:80",
        "backend api",
        "    server s1 127.0.0.1:81",
        "    server s2 127.0.0.1:82",
      ].join("\n"),
    );
  });

  it("skips generated names when renaming a conflicting explicit server", () => {
    const content =
      "backend web\n    server-template srv 1-2147483647 127.0.0.1:80\n    server srv2 127.0.0.1:81";
    const document = createDocument(content);
    const actions = actionsFor(document, [diagnosticFor(document, 1)]);
    expect(applyEdits(content, recordedEdits(actions[0]))).toContain("server srv2_2 127.0.0.1:81");
  });

  it("skips a suffix that would generate a collision under the replacement prefix", () => {
    const content =
      "backend web\n    server-template srv 3 127.0.0.1:80\n    server-template srv 2 127.0.0.1:81\n    server-template srv_2 1-3 127.0.0.1:82";
    const document = createDocument(content);
    const actions = actionsFor(document, [diagnosticFor(document, 2)]);
    expect(applyEdits(content, recordedEdits(actions[0]))).toContain("server-template srv_3 2");
  });

  it("renames a later server-template prefix", () => {
    const content = [
      "backend web",
      "    server-template srv 3 google.com:80",
      "    server-template srv 2 example.com:80",
    ].join("\n");
    const document = createDocument(content);
    const actions = actionsFor(document, [diagnosticFor(document, 2)]);
    const rename = actionByTitle(actions, "Rename server 'srv' to 'srv_2'");

    expect(applyEdits(content, recordedEdits(rename))).toContain(
      "server-template srv_2 2 example.com:80",
    );
  });

  it("ignores unrelated diagnostics", () => {
    const document = createDocument(
      "backend web\n    server s1 127.0.0.1:80\n    server s1 127.0.0.1:81",
    );
    const other = diagnosticFor(document, 2);
    other.code = "unknown-keyword";

    expect(actionsFor(document, [other])).toEqual([]);
  });

  it("ignores diagnostics from another source", () => {
    const document = createDocument(
      "backend web\n    server s1 127.0.0.1:80\n    server s1 127.0.0.1:81",
    );
    const other = diagnosticFor(document, 2);
    other.source = "other";

    expect(actionsFor(document, [other])).toEqual([]);
  });

  it("skips a taken web_2 and uses web_3", () => {
    const content = [
      "backend web",
      "    server web 127.0.0.1:80",
      "    server web_2 127.0.0.1:81",
      "    server web 127.0.0.1:82",
    ].join("\n");
    const document = createDocument(content);
    const actions = actionsFor(document, [diagnosticFor(document, 3)]);

    expect(actionByTitle(actions, "Rename server 'web' to 'web_3'")).toBeDefined();
  });

  it("deletes an identical later line that is not the last line", () => {
    const content = [
      "backend web",
      "    server s1 127.0.0.1:80 check",
      "    server s1 127.0.0.1:80 check",
      "    server s2 127.0.0.1:81",
    ].join("\n");
    const document = createDocument(content);
    const actions = actionsFor(document, [diagnosticFor(document, 2)]);
    const deleteAction = actionByTitle(actions, "Delete duplicate server line");

    expect(applyEdits(content, recordedEdits(deleteAction))).toBe(
      ["backend web", "    server s1 127.0.0.1:80 check", "    server s2 127.0.0.1:81"].join("\n"),
    );
  });

  it("ignores a diagnostic whose range does not match a server name", () => {
    const document = createDocument(
      "backend web\n    server s1 127.0.0.1:80\n    server s1 127.0.0.1:81",
    );
    const diagnostic = diagnosticFor(document, 2);
    diagnostic.range = new vscode.Range(2, 0, 2, 1);

    expect(actionsFor(document, [diagnostic])).toEqual([]);
  });

  it("ignores a duplicate-server diagnostic on a unique server name", () => {
    const document = createDocument("backend web\n    server s1 127.0.0.1:80");
    expect(actionsFor(document, [diagnosticFor(document, 1)])).toEqual([]);
  });

  it("emits one set of actions when the same server is diagnosed twice", () => {
    const document = createDocument(
      "backend web\n    server s1 127.0.0.1:80\n    server s1 127.0.0.1:81",
    );
    const actions = actionsFor(document, [diagnosticFor(document, 2), diagnosticFor(document, 2)]);

    expect(actions.filter((action) => action.title === "Rename server 's1' to 's2'")).toHaveLength(
      1,
    );
  });
});
