import { describe, expect, it } from "vitest";
import * as vscode from "vscode";

import {
  CODE_ACTION_RULES,
  provideHaproxyCodeActions,
  versionedCodeActionsOutsideSupport,
} from "../../../src/diagnostics/codeActions";
import { makeDiagnostic } from "../../../src/diagnostics/diagnosticUtils";
import { createDocument } from "../../helpers/document";
import { loadSchemaBundle } from "../../helpers/schema";

interface RecordedEdit {
  range: vscode.Range;
  newText: string;
}

interface RecordedInsert {
  position: vscode.Position;
  newText: string;
}

function diagnostic(
  line: number,
  start: number,
  end: number,
  message: string,
  code: string,
): vscode.Diagnostic {
  return makeDiagnostic(
    new vscode.Range(line, start, line, end),
    message,
    vscode.DiagnosticSeverity.Error,
    code,
  );
}

function actionsFor(content: string, diagnostics: vscode.Diagnostic[], version = "3.4") {
  const document = createDocument(content);
  const bundle = loadSchemaBundle(version);
  return {
    document,
    actions: provideHaproxyCodeActions({
      document,
      context: { diagnostics, only: undefined, triggerKind: 1 },
      schema: bundle.schema,
      languageData: bundle.languageData,
      maxSymbolLines: 4000,
    }),
  };
}

function recordedEdits(action: vscode.CodeAction | undefined): RecordedEdit[] {
  return (action?.edit as unknown as { edits: RecordedEdit[] } | undefined)?.edits ?? [];
}

function recordedInserts(action: vscode.CodeAction | undefined): RecordedInsert[] {
  return (
    (action?.edit as unknown as { insertions: RecordedInsert[] } | undefined)?.insertions ?? []
  );
}

function applyAction(content: string, action: vscode.CodeAction | undefined): string {
  const lines = content.split("\n");
  const edits = [...recordedEdits(action)].sort((left, right) => {
    if (left.range.start.line !== right.range.start.line) {
      return right.range.start.line - left.range.start.line;
    }
    return right.range.start.character - left.range.start.character;
  });
  for (const edit of edits) {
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
  const inserts = [...recordedInserts(action)].sort((left, right) => {
    if (left.position.line !== right.position.line) {
      return right.position.line - left.position.line;
    }
    return right.position.character - left.position.character;
  });
  for (const insert of inserts) {
    const line = lines[insert.position.line] ?? "";
    const next =
      line.slice(0, insert.position.character) +
      insert.newText +
      line.slice(insert.position.character);
    lines.splice(insert.position.line, 1, ...next.split("\n"));
  }
  return lines.join("\n");
}

function actionByTitle(actions: vscode.CodeAction[], title: string): vscode.CodeAction | undefined {
  return actions.find((action) => action.title === title);
}

describe("HAProxy code action registry", () => {
  it("checks version windows for empty argument fixes", () => {
    expect(versionedCodeActionsOutsideSupport(["2.6"])).toContain("empty-argument");
    expect(versionedCodeActionsOutsideSupport(["3.4"])).not.toContain("empty-argument");
  });

  it("skips a code-action rule that throws", () => {
    const rule = CODE_ACTION_RULES.find((entry) => entry.id === "close-delimiters");
    if (!rule) {
      throw new Error("expected close-delimiters rule");
    }
    const original = rule.provide;
    rule.provide = () => {
      throw new Error("boom");
    };
    try {
      const { actions } = actionsFor("frontend web\n    acl host hdr(host", [
        diagnostic(1, 18, 19, "missing closing ')'", "delimiter-unclosed"),
      ]);
      expect(actions.some((action) => action.title.startsWith("Insert missing"))).toBe(false);
    } finally {
      rule.provide = original;
    }
  });

  it("suggests use_backend for the unknown keyword use-backend", () => {
    const content = "frontend web\n    use-backend api";
    const { actions } = actionsFor(content, [
      diagnostic(
        1,
        4,
        15,
        "Unknown keyword 'use-backend' in section 'frontend'",
        "unknown-keyword",
      ),
    ]);
    const fix = actionByTitle(actions, "Replace 'use-backend' with 'use_backend'");
    expect(fix?.isPreferred).toBe(true);
    expect(applyAction(content, fix)).toBe("frontend web\n    use_backend api");
  });

  it("rewrites removed timeout keywords", () => {
    const content = "defaults\n    clitimeout 5s";
    const { actions } = actionsFor(
      content,
      [
        diagnostic(
          1,
          4,
          14,
          "the 'clitimeout' directive is not supported anymore since HAProxy 2.1. Use 'timeout client'.",
          "removed-keyword",
        ),
      ],
      "2.6",
    );
    const fix = actionByTitle(actions, "Replace 'clitimeout' with 'timeout client'");
    expect(applyAction(content, fix)).toBe("defaults\n    timeout client 5s");
  });

  it.each(["req.hdr( }", "req.hdr(host -m found } # next", "req.hdr(host}"])(
    "closes a fetch inside an existing ACL brace in %s",
    (tail) => {
      const content = "frontend web\n    http-request deny if { " + tail;
      const start = content.split("\n")[1].indexOf("(");
      const { actions } = actionsFor(content, [
        diagnostic(1, start, start + 1, "missing closing ')'", "delimiter-unclosed"),
      ]);
      const fix = actionByTitle(actions, "Insert missing ')'");
      expect(applyAction(content, fix)).toBe(content.replace(/req\.hdr\([^ }\n]*/, "$&)"));
    },
  );

  it("offers a local non-preferred override only for inherited check at the current track token", () => {
    const content =
      'defaults web\n  default-server check\nbackend api from web\n  server s 127.0.0.1:80 "track" Primary # keep';
    const start = content.split("\n")[3].indexOf('"track"');
    const info = diagnostic(3, start, start + 7, "inherited conflict", "conflicting-options");
    const fixes = (text: string) =>
      actionsFor(text, [info]).actions.filter((a) => a.title.includes("no-check"));
    const actions = fixes(content);
    expect(actions).toHaveLength(1);
    expect(actions[0].isPreferred).toBe(false);
    expect(applyAction(content, actions[0])).toBe(content.replace('"track"', 'no-check "track"'));
    expect(fixes(content.replace("default-server check", "default-server no-check"))).toEqual([]);
    expect(fixes(content.replace('"track"', "   track"))).toEqual([]);
    expect(
      fixes(content.replace("default-server check", "default-server check init-state up")),
    ).toEqual([]);
    expect(fixes(content.replace('"track"', "check track"))).toEqual([]);
    expect(fixes(content.replace("server s", "cookie s"))).toEqual([]);
  });
  it("offers only compatible additions for preserve without replacing user text", () => {
    const content = "backend web\n  cookie SID preserve # keep";
    const start = content.split("\n")[1].indexOf("preserve");
    const diag = diagnostic(1, start, start + 8, "requires a mode", "missing-required-option");
    const { actions } = actionsFor(content, [diag]);
    const fixes = actions.filter((a) => a.title.startsWith("Add '"));
    expect(fixes.map((a) => applyAction(content, a))).toEqual([
      "backend web\n  cookie SID insert preserve # keep",
      "backend web\n  cookie SID indirect preserve # keep",
    ]);
    expect(fixes.some((a) => a.isPreferred)).toBe(false);
    for (const mode of ["insert", "rewrite"]) {
      expect(
        actionsFor(content.replace("#", mode + " #"), [diag]).actions.some((a) =>
          a.title.startsWith("Add '"),
        ),
      ).toBe(false);
    }
    expect(
      actionsFor(content.replace("#", "prefix #"), [diag])
        .actions.filter((a) => a.title.startsWith("Add '"))
        .map((a) => a.title),
    ).toEqual(["Add 'indirect' before 'preserve'"]);
  });

  it("closes an unclosed sample expression", () => {
    const content = "frontend web\n    acl host hdr(host";
    const start = content.split("\n")[1]?.indexOf("(") ?? -1;
    const { document, actions } = actionsFor(content, [
      diagnostic(1, start, start + 1, "missing closing ')'", "delimiter-unclosed"),
    ]);
    const fix = actions.find((action) => action.title.startsWith("Insert missing"));
    expect(fix).toBeDefined();
    expect(applyAction(content, fix)).toBe("frontend web\n    acl host hdr(host)");
    expect(document.lineAt(1).text).toContain("hdr(host");
  });

  it("inserts expose-experimental-directives in global", () => {
    const content = "global\n    daemon\nfrontend web\n    bind :80";
    const { actions } = actionsFor(content, [
      diagnostic(
        3,
        4,
        8,
        "'quic' is experimental and requires 'expose-experimental-directives' in the 'global' section before this directive.",
        "experimental-keyword",
      ),
    ]);
    const fix = actionByTitle(actions, "Insert 'expose-experimental-directives' in global");
    expect(applyAction(content, fix)).toContain(
      "global\n    expose-experimental-directives\n    daemon",
    );
  });

  it("inserts mode http for an HTTP-only directive", () => {
    const content = "frontend web\n    bind :80\n    http-request deny";
    const { actions } = actionsFor(content, [
      diagnostic(
        2,
        4,
        16,
        "'http-request' is not supported in mode 'tcp' (allowed in: http)",
        "wrong-context",
      ),
    ]);
    const fix = actionByTitle(actions, "Insert 'mode http'");
    expect(applyAction(content, fix)).toBe(
      "frontend web\n    mode http\n    bind :80\n    http-request deny",
    );
  });

  it("creates an ACL stub and can delete an unused ACL", () => {
    const missing = "frontend web\n    http-request deny if allowed";
    const stubActions = actionsFor(missing, [
      diagnostic(
        1,
        26,
        33,
        "Acl 'allowed' is referenced but not defined in this file",
        "missing-reference",
      ),
    ]).actions;
    const stub = actionByTitle(stubActions, "Create ACL 'allowed' stub");
    expect(applyAction(missing, stub)).toContain("acl allowed always_true");

    const unused = "frontend web\n    acl allowed always_true";
    const deleteActions = actionsFor(unused, [
      diagnostic(
        1,
        0,
        28,
        "ACL 'allowed' is defined but never referenced in this section",
        "unused-acl",
      ),
    ]).actions;
    const remove = actionByTitle(deleteActions, "Delete unused ACL");
    expect(applyAction(unused, remove)).toBe("frontend web");
  });

  it("does not offer 3.2 empty-argument fixes on HAProxy 3.0", () => {
    const { actions } = actionsFor(
      'frontend web\n    acl ok path ""',
      [diagnostic(1, 16, 18, "Argument number 3 is empty", "empty-argument")],
      "3.0",
    );
    expect(actionByTitle(actions, "Remove empty argument")).toBeUndefined();
  });
});
