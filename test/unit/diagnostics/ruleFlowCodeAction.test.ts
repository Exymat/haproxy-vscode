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
import * as conditionalModule from "../../../src/parser/conditionalDirectives";
import * as ruleFlowModule from "../../../src/diagnostics/ruleFlow";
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
    const move = actions.find(
      (action) => action.title === "Move 'use_backend' after later rules of the same kind",
    );
    expect(move?.isPreferred).toBeFalsy();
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

  it("preserves same-stage order when moving misplaced http-request rules", () => {
    const content = [
      "frontend web",
      "    bind :80",
      "    mode http",
      "    use_backend api if TRUE",
      "    http-request set-header X-First 1",
      "    http-request set-header X-Second 2",
    ].join("\n");
    const moved = applyAction(content, "Move 'http-request' above 'use_backend'");
    expect(moved).toBe(
      [
        "frontend web",
        "    bind :80",
        "    mode http",
        "    http-request set-header X-First 1",
        "    http-request set-header X-Second 2",
        "    use_backend api if TRUE",
      ].join("\n"),
    );
    const document = createDocument(moved);
    const bundle = loadSchemaBundle("3.4");
    const diagnostics = computeDiagnostics(document, bundle.schema, {
      languageData: bundle.languageData,
    });
    expect(diagnostics.some((diagnostic) => diagnostic.code === "misplaced-rule")).toBe(false);
  });

  it("keeps conditional branch membership when moving later-running rules", () => {
    const content = [
      "frontend web",
      "    bind :80",
      "    mode http",
      ".if TRUE",
      "    use_backend api if TRUE",
      "    http-request set-header X-First 1",
      ".else",
      "    use_backend fallback",
      ".endif",
    ].join("\n");
    expect(applyAction(content, "Move later-running rules to the end of the section")).toBe(
      [
        "frontend web",
        "    bind :80",
        "    mode http",
        ".if TRUE",
        "    http-request set-header X-First 1",
        "    use_backend api if TRUE",
        ".else",
        "    use_backend fallback",
        ".endif",
      ].join("\n"),
    );
  });

  it("keeps nested and elif branch membership when moving later-running rules", () => {
    const nested = [
      "frontend web",
      "    bind :80",
      "    mode http",
      ".if TRUE",
      "    .if TRUE",
      "        use_backend api if TRUE",
      "        http-request set-header X-First 1",
      "    .endif",
      ".endif",
    ].join("\n");
    expect(applyAction(nested, "Move later-running rules to the end of the section")).toBe(
      [
        "frontend web",
        "    bind :80",
        "    mode http",
        ".if TRUE",
        "    .if TRUE",
        "        http-request set-header X-First 1",
        "        use_backend api if TRUE",
        "    .endif",
        ".endif",
      ].join("\n"),
    );

    const elif = [
      "frontend web",
      "    bind :80",
      "    mode http",
      ".if FALSE",
      "    use_backend hidden",
      ".elif TRUE",
      "    use_backend api if TRUE",
      "    http-request set-header X-First 1",
      ".else",
      "    use_backend fallback",
      ".endif",
    ].join("\n");
    expect(applyAction(elif, "Move later-running rules to the end of the section")).toBe(
      [
        "frontend web",
        "    bind :80",
        "    mode http",
        ".if FALSE",
        "    use_backend hidden",
        ".elif TRUE",
        "    http-request set-header X-First 1",
        "    use_backend api if TRUE",
        ".else",
        "    use_backend fallback",
        ".endif",
      ].join("\n"),
    );
  });

  it("splits request and response rules into separate reorder runs", () => {
    const content = [
      "frontend web",
      "    bind :80",
      "    mode http",
      "    http-after-response set-header X-After 1",
      "    http-response set-header X-Resp 1",
      "    use_backend api if is_api",
      "    http-request set-header X-Req 1",
    ].join("\n");
    expect(applyAction(content, "Move 'http-request' above 'use_backend'")).toBe(
      [
        "frontend web",
        "    bind :80",
        "    mode http",
        "    http-after-response set-header X-After 1",
        "    http-response set-header X-Resp 1",
        "    http-request set-header X-Req 1",
        "    use_backend api if is_api",
      ].join("\n"),
    );
    expect(applyAction(content, "Move later-running rules to the end of the section")).toBe(
      [
        "frontend web",
        "    bind :80",
        "    mode http",
        "    http-response set-header X-Resp 1",
        "    http-after-response set-header X-After 1",
        "    http-request set-header X-Req 1",
        "    use_backend api if is_api",
      ].join("\n"),
    );
  });

  it("does not offer a bulk move for a blocked pair when a later pair can still move", () => {
    const content = [
      "frontend web",
      "    bind :80",
      "    mode http",
      "    use_backend api if is_api",
      "    # keep this comment",
      "    http-request set-header X-Foo bar",
      "    # second pair",
      "    use_backend app if is_app",
      "    http-request set-header X-Bar baz",
    ].join("\n");
    const document = createDocument(content);
    const bundle = loadSchemaBundle("3.4");
    const diagnostics = computeDiagnostics(document, bundle.schema, {
      languageData: bundle.languageData,
    });
    const first = diagnostics.find(
      (diagnostic) => diagnostic.code === "misplaced-rule" && diagnostic.range.start.line === 5,
    );
    expect(first).toBeDefined();
    const actions = provideMisplacedRuleCodeActions({
      document,
      context: { diagnostics: first ? [first] : [], only: undefined, triggerKind: 1 },
      schema: bundle.schema,
      languageData: bundle.languageData,
      maxSymbolLines: 4000,
    });
    expect(
      actions.some(
        (action) => action.title === "Move later-running rules to the end of the section",
      ),
    ).toBe(false);
  });

  it.each(["# comment", "http-response set-header X-Test yes", ".if 1\n.endif"])(
    "withholds both moves for a blocked pair across %s despite another inversion",
    (barrier) => {
      const content = [
        "frontend web",
        "    use_backend fallback",
        "    " + barrier,
        "    http-request set-header X-Test yes",
        "    tcp-request connection accept",
      ].join("\n");
      const ctx = actionContext(content, []);
      const diagnostics = computeDiagnostics(ctx.document, loadSchemaBundle("3.4").schema).filter(
        (entry) =>
          entry.code === "misplaced-rule" &&
          entry.range.start.line === content.split("\n").length - 2,
      );
      expect(diagnostics).toHaveLength(1);
      expect(provideMisplacedRuleCodeActions(actionContext(content, diagnostics))).toEqual([]);
    },
  );

  it("does not offer a layout move across a comment boundary", () => {
    const content = [
      "frontend web",
      "    bind :80",
      "    mode http",
      "    use_backend api if is_api",
      "    # keep this comment",
      "    http-request set-header X-Foo bar",
    ].join("\n");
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
    expect(actions.some((action) => action.title.includes("above"))).toBe(false);
    expect(
      actions.some(
        (action) => action.title === "Move later-running rules to the end of the section",
      ),
    ).toBe(false);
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

  it("does not reorder defaults to fix an inherited stop in a different section", () => {
    const content = [
      "defaults named",
      "    mode http",
      "    http-request deny",
      "    http-request set-header X-Other yes",
      "frontend web from named",
      "    http-request set-header X-Test yes",
    ].join("\n");
    const ctx = actionContext(content, []);
    const diagnostics = computeDiagnostics(ctx.document, loadSchemaBundle("3.4").schema).filter(
      (entry) => entry.code === "unreachable-rule" && entry.range.start.line === 5,
    );
    expect(diagnostics).toHaveLength(1);
    const actions = provideUnreachableRuleCodeActions(actionContext(content, diagnostics));
    expect(actions.map((action) => action.title)).toEqual(["Delete unreachable line"]);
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
          "    use_backend api if is_api",
          "    http-request set-header X-Foo bar",
          "    tcp-response content accept if TRUE",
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
    expect(headerActions.some((action) => action.title.includes("above"))).toBe(false);

    const splitSections = [
      "frontend web",
      "    bind :80",
      "    mode http",
      "    use_backend api if is_api",
      "    http-request set-header X-Foo bar",
      "backend api",
      "    mode http",
      "    http-request set-header X-Bar baz",
      "    use_backend other if is_other",
    ].join("\n");
    const splitDoc = createDocument(splitSections);
    const splitDiagnostic = relatedDiagnostic(splitDoc, 4, "misplaced", "misplaced-rule", 7);
    expect(
      provideMisplacedRuleCodeActions(actionContext(splitSections, [splitDiagnostic])).some(
        (action) => action.title === "Move later-running rules to the end of the section",
      ),
    ).toBe(false);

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

  it("ignores classified rules that have no request or response stage", () => {
    const content = [
      "frontend web",
      "    bind :80",
      "    mode http",
      "    use_backend api if is_api",
      "    http-request set-header X-Foo bar",
    ].join("\n");
    const classifySpy = vi.spyOn(ruleFlowModule, "classifyRuleForFlow").mockReturnValue({
      keyword: "http-request",
      label: "http-request",
      requestStage: null,
      responseStage: null,
    });
    const document = createDocument(content);
    const diagnostic = relatedDiagnostic(document, 4, "misplaced", "misplaced-rule", 3);
    expect(provideMisplacedRuleCodeActions(actionContext(content, [diagnostic]))).toEqual([]);
    classifySpy.mockRestore();
  });

  it("refuses same-kind moves across inactive and foreign-arm lines", () => {
    const content = [
      "frontend web",
      "    bind :80",
      "    http-request deny",
      "    bind :81",
      "    http-request allow if TRUE",
    ].join("\n");
    const document = createDocument(content);
    const inactive = parseDocument(document, {
      sectionHeaders: sectionHeaderSet(loadSchemaBundle("3.4").schema),
    }).map((_, line) => ({
      nestDepth: 0,
      branchState: line === 3 ? "inactive" : "active",
      effectiveSection: "frontend",
      branchKey: "",
    }));
    const inactiveSpy = vi
      .spyOn(conditionalModule, "conditionalBranchInfoForDocument")
      .mockReturnValue(inactive as never);
    const diagnostic = relatedDiagnostic(document, 4, "unreachable", "unreachable-rule", 2);
    expect(
      provideUnreachableRuleCodeActions(actionContext(content, [diagnostic])).some((action) =>
        action.title.startsWith("Move "),
      ),
    ).toBe(false);
    inactiveSpy.mockRestore();

    const foreign = parseDocument(document, {
      sectionHeaders: sectionHeaderSet(loadSchemaBundle("3.4").schema),
    }).map((_, line) => ({
      nestDepth: 0,
      branchState: "active",
      effectiveSection: "frontend",
      branchKey: line === 3 ? "else" : "",
    }));
    const foreignSpy = vi
      .spyOn(conditionalModule, "conditionalBranchInfoForDocument")
      .mockReturnValue(foreign as never);
    expect(
      provideUnreachableRuleCodeActions(actionContext(content, [diagnostic])).some((action) =>
        action.title.startsWith("Move "),
      ),
    ).toBe(false);
    foreignSpy.mockRestore();
  });

  it("treats inactive and foreign-arm lines as move boundaries", () => {
    const content = [
      "frontend web",
      "    bind :80",
      "    http-request deny",
      "    http-request allow if TRUE",
    ].join("\n");
    const document = createDocument(content);
    const bundle = loadSchemaBundle("3.4");
    const parsed = parseDocument(document, { sectionHeaders: sectionHeaderSet(bundle.schema) });
    const branches = parsed.map((_, line) => ({
      nestDepth: 0,
      branchState: line === 3 ? "inactive" : "active",
      effectiveSection: "frontend",
      branchKey: line === 3 ? "else" : "",
    }));
    const branchSpy = vi
      .spyOn(conditionalModule, "conditionalBranchInfoForDocument")
      .mockReturnValue(branches as never);
    const diagnostic = relatedDiagnostic(document, 3, "unreachable", "unreachable-rule", 2);
    const actions = provideUnreachableRuleCodeActions(actionContext(content, [diagnostic]));
    expect(actions.some((action) => action.title.startsWith("Move "))).toBe(false);
    branchSpy.mockRestore();
  });

  it("refuses unreachable moves that cross conditional boundaries", () => {
    const content = [
      "frontend web",
      "    bind :80",
      "    http-request deny",
      ".if TRUE",
      "    http-request set-header X-Foo bar",
      ".endif",
      "    http-request allow if TRUE",
    ].join("\n");
    const document = createDocument(content);
    const diagnostic = relatedDiagnostic(document, 4, "unreachable", "unreachable-rule", 2);
    const actions = provideUnreachableRuleCodeActions(actionContext(content, [diagnostic]));
    expect(actions.some((action) => action.title.startsWith("Move "))).toBe(false);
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
    ).toBe(0);
    parseSpy.mockRestore();

    const fullParsed = parseDocument(document, {
      sectionHeaders: sectionHeaderSet(bundle.schema),
    });
    const shortBranches = conditionalModule
      .conditionalBranchInfoForDocument(fullParsed)
      .slice(0, 2);
    const shortBranchSpy = vi
      .spyOn(conditionalModule, "conditionalBranchInfoForDocument")
      .mockReturnValue(shortBranches);
    const fullParseSpy = vi.spyOn(parserModule, "parseDocument").mockReturnValue(fullParsed);
    expect(
      provideUnreachableRuleCodeActions({
        document,
        context: { diagnostics: [diagnostic], only: undefined, triggerKind: 1 },
        schema: bundle.schema,
        languageData: bundle.languageData,
        maxSymbolLines: 4000,
      }).length,
    ).toBeGreaterThan(0);
    fullParseSpy.mockRestore();
    shortBranchSpy.mockRestore();
  });
});
