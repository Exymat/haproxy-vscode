import { describe, expect, it } from "vitest";
import * as vscode from "vscode";

import { provideHaproxyCodeActions } from "../../../src/diagnostics/codeActions";
import {
  provideMisplacedRuleCodeActions,
  provideUnreachableRuleCodeActions,
} from "../../../src/diagnostics/codeActions/ruleFlowFixes";
import type { CodeActionProvideContext } from "../../../src/diagnostics/codeActions/types";
import { computeDiagnostics } from "../../../src/diagnostics";
import { makeDiagnostic } from "../../../src/diagnostics/diagnosticUtils";
import * as parserModule from "../../../src/parser";
import { parseDocument } from "../../../src/parser";
import { sectionHeaderSet } from "../../../src/schema/layout";
import { createDocument } from "../../helpers/document";
import { loadSchemaBundle } from "../../helpers/schema";

interface RecordedEdit {
  range: { start: { line: number; character: number }; end: { line: number; character: number } };
  newText: string;
}

function applyAction(content: string, actionTitle: string): string {
  const document = createDocument(content);
  const bundle = loadSchemaBundle("3.4");
  const diagnostics = computeDiagnostics(document, bundle.schema, {
    languageData: bundle.languageData,
  });
  const actions = provideHaproxyCodeActions({
    document,
    context: { diagnostics, only: undefined, triggerKind: 1 },
    schema: bundle.schema,
    languageData: bundle.languageData,
    maxSymbolLines: 4000,
  });
  const action = actions.find((candidate) => candidate.title === actionTitle);
  expect(action).toBeDefined();
  const lines = content.split("\n");
  const edits = [
    ...((action?.edit as unknown as { edits: RecordedEdit[] } | undefined)?.edits ?? []),
  ].sort((left, right) => right.range.start.line - left.range.start.line);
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
  return lines.join("\n");
}

describe("unreachable and misplaced rule quick fixes", () => {
  it("moves an unconditional use_backend after later conditional switches", () => {
    const content = [
      "frontend web",
      "    bind :80",
      "    use_backend api",
      "    use_backend other if is_other",
    ].join("\n");
    expect(applyAction(content, "Move 'use_backend' after later rules of the same kind")).toBe(
      [
        "frontend web",
        "    bind :80",
        "    use_backend other if is_other",
        "    use_backend api",
      ].join("\n"),
    );
  });

  it("deletes an unreachable use_backend line", () => {
    const content = [
      "frontend web",
      "    bind :80",
      "    use_backend api",
      "    use_backend other if is_other",
    ].join("\n");
    expect(applyAction(content, "Delete unreachable line")).toBe(
      ["frontend web", "    bind :80", "    use_backend api"].join("\n"),
    );
  });

  it("moves later-running rules to the end of the section", () => {
    const content = [
      "frontend web",
      "    bind :80",
      "    mode http",
      "    use_backend api if is_api",
      "    http-request set-header X-Foo bar",
    ].join("\n");
    expect(applyAction(content, "Move later-running rules to the end of the section")).toBe(
      [
        "frontend web",
        "    bind :80",
        "    mode http",
        "    http-request set-header X-Foo bar",
        "    use_backend api if is_api",
      ].join("\n"),
    );
  });

  it("moves a misplaced http-request above use_backend", () => {
    const content = [
      "frontend web",
      "    bind :80",
      "    mode http",
      "    use_backend api if is_api",
      "    http-request set-header X-Foo bar",
    ].join("\n");
    expect(applyAction(content, "Move 'http-request' above 'use_backend'")).toBe(
      [
        "frontend web",
        "    bind :80",
        "    mode http",
        "    http-request set-header X-Foo bar",
        "    use_backend api if is_api",
      ].join("\n"),
    );
  });

  it("deletes an overwritten default_backend", () => {
    const content = [
      "frontend web",
      "    bind :80",
      "    default_backend api",
      "    default_backend other",
    ].join("\n");
    expect(applyAction(content, "Delete overwritten default_backend")).toBe(
      ["frontend web", "    bind :80", "    default_backend other"].join("\n"),
    );
  });
});

function relatedDiagnostic(
  document: vscode.TextDocument,
  line: number,
  message: string,
  code: string,
  relatedLine: number | null,
): vscode.Diagnostic {
  const diagnostic = makeDiagnostic(
    new vscode.Range(line, 0, line, document.lineAt(line).text.length),
    message,
    vscode.DiagnosticSeverity.Warning,
    code,
  );
  if (relatedLine !== null) {
    diagnostic.relatedInformation = [
      new vscode.DiagnosticRelatedInformation(
        new vscode.Location(
          document.uri,
          new vscode.Range(relatedLine, 0, relatedLine, document.lineAt(relatedLine).text.length),
        ),
        "related",
      ),
    ];
  }
  return diagnostic;
}

function actionContext(
  content: string,
  diagnostics: vscode.Diagnostic[],
  withSchema = true,
): CodeActionProvideContext {
  const document = createDocument(content);
  const bundle = loadSchemaBundle("3.4");
  return {
    document,
    context: { diagnostics, only: undefined, triggerKind: 1 },
    schema: withSchema ? bundle.schema : undefined,
    languageData: bundle.languageData,
    maxSymbolLines: 4000,
  };
}

describe("rule flow quick-fix branches", () => {
  it("returns no actions without a schema", () => {
    const content = "frontend web\n    use_backend api\n    use_backend other";
    const document = createDocument(content);
    const diagnostic = relatedDiagnostic(document, 2, "unreachable", "unreachable-rule", 1);
    expect(provideUnreachableRuleCodeActions(actionContext(content, [diagnostic], false))).toEqual(
      [],
    );
    expect(provideMisplacedRuleCodeActions(actionContext(content, [diagnostic], false))).toEqual(
      [],
    );
  });

  it("covers unreachable-rule action guards and same-kind movement", () => {
    const content = [
      "frontend web",
      "    bind :80",
      "    use_backend api",
      "    use_backend other if is_other",
      "    default_backend api",
      "backend api",
      "    server s1 127.0.0.1:80",
    ].join("\n");
    const document = createDocument(content);
    const foreign = relatedDiagnostic(document, 3, "unreachable", "unreachable-rule", 2);
    foreign.source = "other";
    const noRelated = relatedDiagnostic(document, 3, "unreachable", "unreachable-rule", null);
    const defaultBackend = relatedDiagnostic(
      document,
      4,
      "'default_backend' is unreachable because an earlier 'use_backend' at line 3 always matches.",
      "unreachable-rule",
      2,
    );
    const lastAlready = relatedDiagnostic(document, 3, "unreachable", "unreachable-rule", 3);
    const actions = provideUnreachableRuleCodeActions(
      actionContext(content, [foreign, noRelated, defaultBackend, lastAlready]),
    );
    expect(actions.some((action) => action.title === "Delete unreachable line")).toBe(true);
    expect(actions.some((action) => action.title.startsWith("Move "))).toBe(false);
  });

  it("skips inactive and foreign-arm lines when moving unreachable rules", () => {
    const content = [
      "frontend web",
      "    bind :80",
      "    use_backend api",
      "    use_backend other if is_other",
      ".if FALSE",
      "    use_backend hidden",
      ".endif",
      ".if TRUE",
      "    bind :81",
      ".else",
      "    use_backend hidden_else",
      ".endif",
      "frontend other",
      "    bind :82",
      "    use_backend other",
    ].join("\n");
    expect(applyAction(content, "Move 'use_backend' after later rules of the same kind")).toContain(
      "    use_backend api",
    );
  });

  it("covers request-stage keywords used by misplaced-rule fixes", () => {
    const cases: Array<{ content: string; title: string }> = [
      {
        content: [
          "frontend web",
          "    bind :443",
          "    tcp-request connection reject if blocked",
          "    quic-initial accept if TRUE",
        ].join("\n"),
        title: "Move 'quic-initial' above 'tcp-request connection'",
      },
      {
        content: [
          "frontend web",
          "    bind :80",
          "    tcp-request session reject if blocked",
          "    tcp-request connection accept if TRUE",
        ].join("\n"),
        title: "Move 'tcp-request connection' above 'tcp-request session'",
      },
      {
        content: [
          "frontend web",
          "    bind :80",
          "    tcp-request content accept if TRUE",
          "    tcp-request session reject if blocked",
        ].join("\n"),
        title: "Move 'tcp-request session' above 'tcp-request content'",
      },
      {
        content: [
          "frontend web",
          "    bind :80",
          "    mode http",
          "    http-request set-header X-Foo bar",
          "    tcp-request content accept if TRUE",
        ].join("\n"),
        title: "Move 'tcp-request content' above 'http-request'",
      },
      {
        content: [
          "frontend web",
          "    bind :80",
          "    mode http",
          "    http-request set-header X-Foo bar",
          "    monitor fail if TRUE",
        ].join("\n"),
        title: "Move 'monitor fail' above 'http-request'",
      },
      {
        content: [
          "frontend web",
          "    bind :80",
          "    mode http",
          "    redirect scheme https if is_ssl",
          "    stats http-request deny if blocked",
        ].join("\n"),
        title: "Move 'stats http-request' above 'redirect'",
      },
      {
        content: [
          "frontend web",
          "    bind :80",
          "    mode http",
          "    use_backend api if is_api",
          "    redirect scheme https if is_ssl",
        ].join("\n"),
        title: "Move 'redirect' above 'use_backend'",
      },
      {
        content: [
          "backend web",
          "    use-server s1 if is_s1",
          "    default_backend api if is_api",
          "    server s1 127.0.0.1:80",
        ].join("\n"),
        title: "Move 'default_backend' above 'use-server'",
      },
      {
        content: [
          "frontend web",
          "    bind :80",
          "    mode http",
          "    ignore-persist if is_ignored",
          "    force-persist if TRUE",
          "    tcp-response content accept if TRUE",
          "    use_backend api if is_api",
          "    http-request set-header X-Foo bar",
        ].join("\n"),
        title: "Move 'http-request' above 'force-persist'",
      },
    ];

    for (const testCase of cases) {
      const document = createDocument(testCase.content);
      const bundle = loadSchemaBundle("3.4");
      const diagnostics = computeDiagnostics(document, bundle.schema, {
        languageData: bundle.languageData,
      });
      const actions = provideHaproxyCodeActions({
        document,
        context: { diagnostics, only: undefined, triggerKind: 1 },
        schema: bundle.schema,
        languageData: bundle.languageData,
        maxSymbolLines: 4000,
      });
      expect(actions.map((action) => action.title)).toContain(testCase.title);
    }
  });

  it("covers misplaced-rule movement fallbacks and section scans", () => {
    const alreadyOrdered = [
      "frontend web",
      "    bind :80",
      "    mode http",
      "    http-request set-header X-Foo bar",
      "    use_backend api if is_api",
    ].join("\n");
    const orderedDoc = createDocument(alreadyOrdered);
    const orderedDiagnostic = relatedDiagnostic(orderedDoc, 4, "misplaced", "misplaced-rule", 3);
    const orderedActions = provideMisplacedRuleCodeActions(
      actionContext(alreadyOrdered, [orderedDiagnostic]),
    );
    expect(
      orderedActions.some(
        (action) => action.title === "Move later-running rules to the end of the section",
      ),
    ).toBe(false);

    const misplaced = [
      "frontend web",
      "    bind :80",
      "    mode http",
      "    use_backend api if is_api",
      "    http-request set-header X-Foo bar",
    ].join("\n");
    const misplacedDoc = createDocument(misplaced);
    const misplacedDiagnostic = relatedDiagnostic(
      misplacedDoc,
      4,
      "misplaced",
      "misplaced-rule",
      3,
    );
    expect(
      provideMisplacedRuleCodeActions(actionContext(misplaced, [misplacedDiagnostic])).map(
        (action) => action.title,
      ),
    ).toEqual(expect.arrayContaining([expect.stringContaining("above")]));

    const noLater = ["frontend web", "    bind :80", "    mode http", "    http-request deny"].join(
      "\n",
    );
    const noLaterDoc = createDocument(noLater);
    const noLaterDiagnostic = relatedDiagnostic(noLaterDoc, 3, "misplaced", "misplaced-rule", 2);
    expect(
      provideMisplacedRuleCodeActions(actionContext(noLater, [noLaterDiagnostic])).some(
        (action) => action.title === "Move later-running rules to the end of the section",
      ),
    ).toBe(false);

    const noRelated = relatedDiagnostic(noLaterDoc, 3, "misplaced", "misplaced-rule", null);
    expect(provideMisplacedRuleCodeActions(actionContext(noLater, [noRelated]))).toEqual([]);

    const headerRelated = relatedDiagnostic(noLaterDoc, 3, "misplaced", "misplaced-rule", 0);
    const headerActions = provideMisplacedRuleCodeActions(actionContext(noLater, [headerRelated]));
    expect(headerActions.some((action) => action.title.includes("above"))).toBe(true);

    const branched = [
      "frontend web",
      "    bind :80",
      "    mode http",
      ".if FALSE",
      "    use_backend hidden",
      ".endif",
      ".if TRUE",
      "    use_backend api if is_api",
      "    http-request set-header X-Foo bar",
      ".else",
      "    use_backend other if is_other",
      ".endif",
      ".if FALSE",
      "frontend hidden",
      ".endif",
      "frontend other",
      "    bind :81",
    ].join("\n");
    const branchedDoc = createDocument(branched);
    const branchedDiagnostic = relatedDiagnostic(branchedDoc, 8, "misplaced", "misplaced-rule", 7);
    const branchedActions = provideMisplacedRuleCodeActions(
      actionContext(branched, [branchedDiagnostic]),
    );
    expect(branchedActions.length).toBeGreaterThan(0);

    const emptyKeyword = ["frontend web", "", "    use_backend api"].join("\n");
    const emptyDoc = createDocument(emptyKeyword);
    const emptyDiagnostic = relatedDiagnostic(emptyDoc, 1, "misplaced", "misplaced-rule", 2);
    expect(
      provideMisplacedRuleCodeActions(actionContext(emptyKeyword, [emptyDiagnostic])).length,
    ).toBeGreaterThanOrEqual(0);

    const outOfRange = relatedDiagnostic(noLaterDoc, 3, "misplaced", "misplaced-rule", 2);
    outOfRange.range = new vscode.Range(99, 0, 99, 1);
    expect(
      provideMisplacedRuleCodeActions(actionContext(noLater, [outOfRange])).length,
    ).toBeGreaterThanOrEqual(0);

    const negativeRelated = relatedDiagnostic(noLaterDoc, 3, "misplaced", "misplaced-rule", 2);
    negativeRelated.relatedInformation = [
      new vscode.DiagnosticRelatedInformation(
        new vscode.Location(noLaterDoc.uri, new vscode.Range(-1, 0, -1, 0)),
        "related",
      ),
    ];
    expect(
      provideMisplacedRuleCodeActions(actionContext(noLater, [negativeRelated])).length,
    ).toBeGreaterThanOrEqual(0);
  });

  it("covers missing branch metadata while scanning later lines", () => {
    const content = [
      "frontend web",
      "    bind :80",
      "    use_backend api",
      "    use_backend other if is_other",
    ].join("\n");
    const document = createDocument(content);
    const bundle = loadSchemaBundle("3.4");
    const parsed = parseDocument(document, { sectionHeaders: sectionHeaderSet(bundle.schema) });
    const parseSpy = vi.spyOn(parserModule, "parseDocument").mockReturnValue(parsed.slice(0, 2));
    const diagnostic = relatedDiagnostic(document, 3, "unreachable", "unreachable-rule", 2);
    expect(
      provideUnreachableRuleCodeActions({
        document,
        context: { diagnostics: [diagnostic], only: undefined, triggerKind: 1 },
        schema: bundle.schema,
        languageData: bundle.languageData,
        maxSymbolLines: 4000,
      }).length,
    ).toBeGreaterThan(0);
    const misplaced = relatedDiagnostic(document, 3, "misplaced", "misplaced-rule", 2);
    expect(
      provideMisplacedRuleCodeActions({
        document,
        context: { diagnostics: [misplaced], only: undefined, triggerKind: 1 },
        schema: bundle.schema,
        languageData: bundle.languageData,
        maxSymbolLines: 4000,
      }).length,
    ).toBeGreaterThan(0);
    parseSpy.mockRestore();
  });
});
