import { describe, expect, it } from "vitest";
import * as vscode from "vscode";

import { workspaceUriKey } from "../../../src/core/uriKey";
import { computeDiagnostics } from "../../../src/diagnostics";
import { provideHaproxyCodeActions } from "../../../src/diagnostics/codeActions";
import { provideCompletenessCodeActions } from "../../../src/diagnostics/codeActions/completenessFixes";
import { diagnosticCodeText } from "../../../src/diagnostics/diagnosticSuppressions";
import { makeDiagnostic } from "../../../src/diagnostics/diagnosticUtils";
import { getDocumentAnalysis } from "../../../src/parser/documentAnalysis";
import {
  inheritedSettingsForSection,
  resolvedSettingsForSection,
} from "../../../src/parser/inheritedSettings";
import type { WorkspaceSymbolIndex } from "../../../src/symbolIndex";
import { createDocument } from "../../helpers/document";
import { loadSchemaBundle } from "../../helpers/schema";
import { setMockWorkspaceFile } from "../../helpers/vscode";
import { buildWorkspace, setupWorkspaceSymbolIndexTests } from "../workspaceSymbolIndex/helpers";

const bundle = loadSchemaBundle("3.4");

function diagnosticsFor(content: string, uri = "file:///completeness.cfg") {
  return computeDiagnostics(createDocument(content, uri), bundle.schema, {
    languageData: bundle.languageData,
    unusedSymbols: false,
    missingReferences: false,
  });
}

function codes(content: string): string[] {
  return diagnosticsFor(content).map((diagnostic) => diagnosticCodeText(diagnostic.code) ?? "");
}

function applyAction(content: string, action: vscode.CodeAction | undefined): string {
  const document = createDocument(content);
  const edit = action?.edit as unknown as {
    insertions: Array<{ position: vscode.Position; newText: string }>;
    edits: Array<{ range: vscode.Range; newText: string }>;
  };
  const changes = [
    ...edit.edits,
    ...edit.insertions.map(({ position, newText }) => ({
      range: new vscode.Range(position, position),
      newText,
    })),
  ].sort((a, b) => document.offsetAt(b.range.start) - document.offsetAt(a.range.start));
  for (const { range, newText } of changes) {
    content =
      content.slice(0, document.offsetAt(range.start)) +
      newText +
      content.slice(document.offsetAt(range.end));
  }
  return content;
}

describe("completeness diagnostics", () => {
  setupWorkspaceSymbolIndexTests();

  it.each([
    [
      "missing-timeout",
      "defaults base\n    timeout client 30s\nfrontend web\n    bind :80\n    timeout client 0 # keep",
      1,
    ],
    ["missing-timeout", "defaults\n    timeout client 0ms\nfrontend web\n    bind :80", 2],
    [
      "missing-timeout",
      "listen app\n    bind :80\n    timeout server 0s\n    server s1 127.0.0.1:8080",
      1,
    ],
    [
      "missing-timeout",
      "backend api\n.if 0\nbackend ignored\n.endif\n    server s1 127.0.0.1:80",
      2,
    ],
    [
      "missing-http-request-timeout",
      "frontend web\n    mode http\n    timeout client 30s\n    timeout http-request 0\n    bind :80",
      1,
    ],
    [
      "mixed-defaults-use",
      "defaults web\n    timeout client 5s\nfrontend a # public\n    bind :80\nfrontend b from web\n    bind :81",
      1,
    ],
    [
      "mixed-defaults-use",
      "defaults web\n    timeout client 5s\nfrontend a\n    bind :80\ndefaults other from web",
      1,
    ],
    [
      "log-format-no-log",
      "global\n    log stdout format raw local0\ndefaults\n    log global\n    timeout client 5s\nfrontend web\n    bind :80\n    no log\n    log-format %ci",
      1,
    ],
    [
      "log-format-no-log",
      "global\n    log stdout format raw local0\ndefaults\n    log-format %ci\n    timeout client 5s\nfrontend web\n    bind :80",
      1,
    ],
    ["unused-http-check", "backend api\n    http-check send", 1],
    ["unused-http-check", "backend api\n    http-check expect status 200", 1],
    ["unused-http-check", "backend api\n.if 0\nbackend ignored\n.endif\n    http-check connect", 1],
    ["unused-tcp-check", "backend api\n    tcp-check connect", 1],
  ] as const)("clears %s after applying each offered fix to %s", (code, content, count) => {
    const diagnostics = diagnosticsFor(content).filter((d) => d.code === code);
    expect(diagnostics).toHaveLength(1);
    const actions = provideCompletenessCodeActions({
      document: createDocument(content),
      context: { diagnostics, only: undefined, triggerKind: 1 },
      schema: bundle.schema,
      languageData: bundle.languageData,
      maxSymbolLines: 4000,
    });
    expect(actions).toHaveLength(count);
    for (const action of actions) {
      const updated = applyAction(content, action);
      expect(codes(updated)).not.toContain(code);
      expect(updated.match(/#.*/g)).toEqual(content.match(/#.*/g));
    }
  });

  it.each([
    "frontend web\n    disabled\n    bind :80\n    log-format %ci",
    "defaults\n    disabled\nbackend api\n    server s1 127.0.0.1:80\n    tcp-check connect",
    "frontend web from unknown\n    mode http\n    bind :80",
    "defaults web from missing\nfrontend a from web\n    bind :80",
    "defaults\n    timeout client 1m\n.if unknown\n    timeout client 5s\n.endif\nfrontend a\n    bind :80",
    "global\n.if 0\n    localpeer mine\n.endif\npeers cluster\n    peer other 127.0.0.1:10001",
    "resolvers dns\n    parse-resolv-conf",
  ])("avoids false positives in %s", (content) => {
    expect(codes(content)).toEqual([]);
  });

  it("honors enabled overrides and quoted zero timeouts", () => {
    expect(
      codes(
        'defaults\n    disabled\nfrontend web\n    enabled\n    timeout client "0"\n    bind :80',
      ),
    ).toEqual(["missing-timeout"]);
  });

  it("does not offer an inactive global logger", () => {
    const content =
      "global\n.if 0\n    log stdout format raw local0\n.endif\nfrontend web\n    timeout client 30s\n    bind :80\n    log-format %ci";
    const diagnostics = diagnosticsFor(content);
    expect(diagnostics.map((d) => d.code)).toEqual(["log-format-no-log"]);
    expect(
      provideCompletenessCodeActions({
        document: createDocument(content),
        context: { diagnostics, only: undefined, triggerKind: 1 },
        schema: bundle.schema,
        maxSymbolLines: 4000,
      }),
    ).toEqual([]);
  });

  it("skips ambiguous workspace defaults", async () => {
    setMockWorkspaceFile("file:///repo/a.cfg", "defaults a\n    timeout client 5s");
    setMockWorkspaceFile("file:///repo/b.cfg", "defaults b\n    timeout client 10s");
    const content = "frontend web\n    bind :80";
    const uri = "file:///repo/web.cfg";
    setMockWorkspaceFile(uri, content);
    await buildWorkspace();
    expect(diagnosticsFor(content, uri)).toEqual([]);
  });

  it("warns when a frontend has no timeout client", () => {
    const diags = diagnosticsFor("frontend web\n    bind :80");
    const missing = diags.find((diag) => diag.code === "missing-timeout");
    expect(missing?.message).toContain("timeout client");
    expect(missing?.message).not.toContain("timeout connect");
  });

  it("accepts timeouts inherited from defaults, including layered from", () => {
    expect(
      codes(
        [
          "defaults base",
          "    timeout client 30s",
          "    timeout connect 5s",
          "    timeout server 30s",
          "    timeout http-request 5s",
          "defaults web from base",
          "    mode http",
          "frontend www from web",
          "    bind :80",
          "backend app from web",
          "    server s1 127.0.0.1:8080",
        ].join("\n"),
      ),
    ).not.toContain("missing-timeout");
  });

  it("does not inherit timeouts from a later defaults without from", () => {
    const found = codes(
      [
        "defaults",
        "    timeout client 30s",
        "    timeout connect 5s",
        "    timeout server 30s",
        "defaults other",
        "    mode http",
        "frontend www",
        "    bind :80",
      ].join("\n"),
    );
    expect(found).toContain("missing-timeout");
  });

  it("treats timeout client 0 as missing and accepts a local override", () => {
    expect(codes("frontend web\n    bind :80\n    timeout client 0")).toContain("missing-timeout");
    expect(
      codes(
        [
          "defaults",
          "    timeout client 30s",
          "frontend web",
          "    bind :80",
          "    timeout client 10s",
        ].join("\n"),
      ),
    ).not.toContain("missing-timeout");
  });

  it("requires connect and server on a backend with servers, unless TCP tunnel is set", () => {
    expect(codes("backend api\n    server s1 127.0.0.1:80")).toContain("missing-timeout");
    expect(codes("backend api")).not.toContain("missing-timeout");
    expect(
      codes(
        [
          "backend api",
          "    timeout connect 5s",
          "    timeout tunnel 1h",
          "    server s1 127.0.0.1:80",
        ].join("\n"),
      ),
    ).not.toContain("missing-timeout");
    expect(
      codes(
        [
          "backend api",
          "    mode http",
          "    timeout connect 5s",
          "    timeout tunnel 1h",
          "    server s1 127.0.0.1:80",
        ].join("\n"),
      ),
    ).toContain("missing-timeout");
  });

  it("warns on listen for client and backend timeouts", () => {
    const message = diagnosticsFor("listen app\n    bind :80\n    server s1 127.0.0.1:80").find(
      (diag) => diag.code === "missing-timeout",
    )?.message;
    expect(message).toContain("timeout client");
    expect(message).toContain("timeout connect");
    expect(message).toContain("timeout server");
  });

  it("stays silent when a from parent cannot be resolved", () => {
    expect(codes("frontend www from missing\n    bind :80")).not.toContain("missing-timeout");
  });

  it("uses an unambiguous workspace defaults file", async () => {
    const defaultsUri = "file:///repo/defaults.cfg";
    const frontendUri = "file:///repo/web.cfg";
    const config = "frontend web\n    bind :80";
    setMockWorkspaceFile(
      defaultsUri,
      "defaults\n    timeout client 30s\n    timeout http-request 5s\n    mode http",
    );
    setMockWorkspaceFile(frontendUri, config);
    await buildWorkspace();
    expect(
      computeDiagnostics(createDocument(config, frontendUri), bundle.schema, {
        unusedSymbols: false,
        missingReferences: false,
      }).map((diag) => diag.code),
    ).not.toContain("missing-timeout");
  });

  it("warns when a named defaults is used both explicitly and implicitly", () => {
    const found = diagnosticsFor(
      [
        "defaults web",
        "    timeout client 30s",
        "    timeout http-request 5s",
        "    mode http",
        "frontend a from web",
        "    bind :80",
        "frontend b",
        "    bind :81",
      ].join("\n"),
    );
    expect(found.some((diag) => diag.code === "mixed-defaults-use")).toBe(true);
    expect(
      codes(
        [
          "defaults web",
          "    timeout client 30s",
          "frontend a from web",
          "    bind :80",
          "frontend b from web",
          "    bind :81",
        ].join("\n"),
      ),
    ).not.toContain("mixed-defaults-use");
  });

  it("warns when http-check or tcp-check rules lack the matching option", () => {
    expect(
      codes("backend api\n    http-check send meth GET uri /\n    server s1 127.0.0.1:80"),
    ).toContain("unused-http-check");
    expect(
      codes(
        [
          "defaults",
          "    option httpchk",
          "backend api",
          "    http-check send meth GET uri /",
          "    timeout connect 5s",
          "    timeout server 30s",
          "    server s1 127.0.0.1:80",
        ].join("\n"),
      ),
    ).not.toContain("unused-http-check");
    expect(
      codes(
        [
          "backend api",
          "    http-check send meth GET uri /",
          "    option httpchk",
          "    timeout connect 5s",
          "    timeout server 30s",
          "    server s1 127.0.0.1:80",
        ].join("\n"),
      ),
    ).not.toContain("unused-http-check");
    expect(codes("backend api\n    tcp-check connect\n    server s1 127.0.0.1:80")).toContain(
      "unused-tcp-check",
    );
    expect(
      codes("backend api\n    http-check disable-on-404\n    server s1 127.0.0.1:80"),
    ).not.toContain("unused-http-check");
  });

  it("warns on resolvers without nameserver, ignored log-format, and incomplete peers", () => {
    expect(codes("resolvers dns")).toContain("resolvers-no-nameserver");
    expect(codes("resolvers dns\n    nameserver ns1 127.0.0.1:53")).not.toContain(
      "resolvers-no-nameserver",
    );
    expect(
      codes("frontend web\n    bind :80\n    timeout client 30s\n    log-format %ci"),
    ).toContain("log-format-no-log");
    expect(
      codes(
        [
          "defaults",
          "    log global",
          "    timeout client 30s",
          "frontend web",
          "    bind :80",
          "    log-format %ci",
        ].join("\n"),
      ),
    ).not.toContain("log-format-no-log");
    expect(
      codes(
        [
          "defaults",
          "    log global",
          "    timeout client 30s",
          "frontend web",
          "    bind :80",
          "    no log",
          "    log-format %ci",
        ].join("\n"),
      ),
    ).toContain("log-format-no-log");
    expect(
      codes("global\n    localpeer hape\npeers cluster\n    peer other 127.0.0.1:10001"),
    ).toContain("incomplete-peers");
    expect(
      diagnosticsFor("global\n    localpeer hape\npeers cluster\n    peer hape").find(
        (diag) => diag.code === "incomplete-peers",
      )?.severity,
    ).toBe(vscode.DiagnosticSeverity.Error);
    expect(
      codes(
        "global\n    localpeer hape\npeers cluster\n    disabled\n    peer other 127.0.0.1:10001",
      ),
    ).not.toContain("incomplete-peers");
    expect(codes("peers cluster")).toContain("incomplete-peers");
  });

  it("hints when an HTTP frontend has timeouts but no timeout http-request", () => {
    expect(codes("frontend web\n    bind :80\n    mode http\n    timeout client 30s")).toContain(
      "missing-http-request-timeout",
    );
    expect(codes("frontend web\n    bind :80\n    timeout client 30s")).not.toContain(
      "missing-http-request-timeout",
    );
    expect(
      codes(
        [
          "defaults",
          "    mode http",
          "    timeout client 30s",
          "frontend web",
          "    bind :80",
        ].join("\n"),
      ),
    ).not.toContain("missing-http-request-timeout");
    expect(
      codes(
        "frontend web\n    bind :80\n    mode http\n    timeout client 30s\n    timeout http-request 5s",
      ),
    ).not.toContain("missing-http-request-timeout");
  });

  it("offers quick fixes for missing timeouts, mixed defaults, check options, and log global", () => {
    const timeoutDoc = createDocument("defaults\n    mode http\nfrontend web\n    bind :80");
    const timeoutDiags = computeDiagnostics(timeoutDoc, bundle.schema, {
      unusedSymbols: false,
      missingReferences: false,
    }).filter((diag) => diag.code === "missing-timeout");
    const timeoutActions = provideHaproxyCodeActions({
      document: timeoutDoc,
      context: { diagnostics: timeoutDiags, only: undefined, triggerKind: 1 },
      schema: bundle.schema,
      languageData: bundle.languageData,
      maxSymbolLines: 4000,
    });
    const addDefaults = timeoutActions.find((action) => action.title.includes("defaults"));
    expect(applyAction(timeoutDoc.getText(), addDefaults)).toContain("timeout client 50000ms");

    const mixed = "defaults web\nfrontend a from web\nfrontend b\n    bind :81";
    const mixedDoc = createDocument(mixed);
    const mixedDiag = computeDiagnostics(mixedDoc, bundle.schema, {
      unusedSymbols: false,
      missingReferences: false,
    }).find((diag) => diag.code === "mixed-defaults-use");
    const mixedActions = provideHaproxyCodeActions({
      document: mixedDoc,
      context: { diagnostics: mixedDiag ? [mixedDiag] : [], only: undefined, triggerKind: 1 },
      schema: bundle.schema,
      languageData: bundle.languageData,
      maxSymbolLines: 4000,
    });
    expect(mixedActions.some((action) => action.title.includes("from web"))).toBe(true);

    const checkDoc = createDocument(
      "backend api\n    http-check connect\n    server s1 127.0.0.1:80",
    );
    const checkDiag = computeDiagnostics(checkDoc, bundle.schema, {
      unusedSymbols: false,
      missingReferences: false,
    }).find((diag) => diag.code === "unused-http-check");
    const checkActions = provideHaproxyCodeActions({
      document: checkDoc,
      context: { diagnostics: checkDiag ? [checkDiag] : [], only: undefined, triggerKind: 1 },
      schema: bundle.schema,
      languageData: bundle.languageData,
      maxSymbolLines: 4000,
    });
    expect(checkActions.some((action) => action.title.includes("option httpchk"))).toBe(true);

    const logDoc = createDocument(
      "global\n    log stdout\nfrontend web\n    bind :80\n    timeout client 30s\n    log-format %ci",
    );
    const logDiag = computeDiagnostics(logDoc, bundle.schema, {
      unusedSymbols: false,
      missingReferences: false,
    }).find((diag) => diag.code === "log-format-no-log");
    const logActions = provideHaproxyCodeActions({
      document: logDoc,
      context: { diagnostics: logDiag ? [logDiag] : [], only: undefined, triggerKind: 1 },
      schema: bundle.schema,
      languageData: bundle.languageData,
      maxSymbolLines: 4000,
    });
    expect(logActions.some((action) => action.title.includes("log global"))).toBe(true);
  });

  it("covers remaining completeness branches and quick-fix fallbacks", () => {
    expect(codes("global\n    maxconn 10")).toEqual([]);
    expect(
      codes(
        ["frontend web", "    bind :80", ".if FALSE", "    timeout client 5s", ".endif"].join("\n"),
      ),
    ).toContain("missing-timeout");
    expect(codes("frontend web\n    mode haterm")).not.toContain("missing-timeout");
    expect(
      codes(
        ["frontend web", "    bind :80", ".if unknown", "    timeout client 5s", ".endif"].join(
          "\n",
        ),
      ),
    ).not.toContain("missing-timeout");
    expect(
      codes(
        [
          "backend api",
          ".if unknown",
          "    timeout connect 5s",
          ".endif",
          "    server s1 127.0.0.1:80",
        ].join("\n"),
      ),
    ).not.toContain("missing-timeout");
    expect(codes("defaults\n    http-check connect")).not.toContain("unused-http-check");
    expect(codes("defaults\n    tcp-check connect")).not.toContain("unused-tcp-check");
    expect(
      codes("backend api\n    http-check send-state\n    server s1 127.0.0.1:80"),
    ).not.toContain("unused-http-check");
    expect(
      codes(
        [
          "defaults",
          "    http-check connect",
          "    option httpchk",
          "backend api",
          "    timeout connect 5s",
          "    timeout server 30s",
          "    server s1 127.0.0.1:80",
        ].join("\n"),
      ),
    ).not.toContain("unused-http-check");
    expect(
      codes(
        [
          "defaults",
          "    tcp-check connect",
          "backend api",
          "    timeout connect 5s",
          "    timeout server 30s",
          "    server s1 127.0.0.1:80",
        ].join("\n"),
      ),
    ).not.toContain("unused-tcp-check");
    expect(
      codes("frontend web\n    bind :80\n    timeout client 30s\n    log-format-sd foo"),
    ).toContain("log-format-no-log");
    expect(codes("frontend web\n    mode log\n    bind :80\n    log-format %ci")).not.toContain(
      "log-format-no-log",
    );
    expect(codes("peers")).not.toContain("incomplete-peers");
    expect(
      codes("global\n    localpeer hape\npeers cluster\n    peer hape 127.0.0.1:10000"),
    ).not.toContain("incomplete-peers");
    expect(codes("peers cluster\n    bind :10000")).not.toContain("incomplete-peers");
    expect(
      codes(["defaults web", ".if unknown", "frontend b", "    bind :80", ".endif"].join("\n")),
    ).not.toContain("mixed-defaults-use");
    expect(codes(["frontend web", "    bind :80", "", "backend api"].join("\n"))).toContain(
      "missing-timeout",
    );

    const emptyDoc = createDocument("frontend web");
    const emptyDiag = computeDiagnostics(emptyDoc, bundle.schema, {
      unusedSymbols: false,
      missingReferences: false,
    }).find((diag) => diag.code === "missing-timeout");
    const emptyActions = provideHaproxyCodeActions({
      document: emptyDoc,
      context: { diagnostics: emptyDiag ? [emptyDiag] : [], only: undefined, triggerKind: 1 },
      schema: bundle.schema,
      languageData: bundle.languageData,
      maxSymbolLines: 4000,
    });
    expect(emptyActions.some((action) => action.title.includes("this section"))).toBe(true);
    expect(emptyActions.some((action) => action.title.includes("Create defaults"))).toBe(true);

    const httpDoc = createDocument(
      "frontend web\n    bind :80\n    mode http\n    timeout client 30s",
    );
    const httpDiag = computeDiagnostics(httpDoc, bundle.schema, {
      unusedSymbols: false,
      missingReferences: false,
    }).find((diag) => diag.code === "missing-http-request-timeout");
    const httpActions = provideHaproxyCodeActions({
      document: httpDoc,
      context: { diagnostics: httpDiag ? [httpDiag] : [], only: undefined, triggerKind: 1 },
      schema: bundle.schema,
      languageData: bundle.languageData,
      maxSymbolLines: 4000,
    });
    expect(httpActions.some((action) => action.title.includes("timeouts"))).toBe(true);

    const tcpDoc = createDocument("backend api\n    tcp-check connect\n    server s1 127.0.0.1:80");
    const tcpDiag = computeDiagnostics(tcpDoc, bundle.schema, {
      unusedSymbols: false,
      missingReferences: false,
    }).find((diag) => diag.code === "unused-tcp-check");
    expect(
      provideHaproxyCodeActions({
        document: tcpDoc,
        context: { diagnostics: tcpDiag ? [tcpDiag] : [], only: undefined, triggerKind: 1 },
        schema: bundle.schema,
        languageData: bundle.languageData,
        maxSymbolLines: 4000,
      }).some((action) => action.title.includes("option tcp-check")),
    ).toBe(true);

    const noSchema = provideHaproxyCodeActions({
      document: emptyDoc,
      context: { diagnostics: emptyDiag ? [emptyDiag] : [], only: undefined, triggerKind: 1 },
      maxSymbolLines: 4000,
    });
    expect(noSchema.filter((action) => action.title.includes("timeouts"))).toEqual([]);
  });

  it("reads localpeer from another workspace file and ignores conflicting names", async () => {
    setMockWorkspaceFile(
      "file:///repo/global.cfg",
      "global\n\n    # comment\n    localpeer hape\nfrontend ignored",
    );
    setMockWorkspaceFile("file:///repo/peers.cfg", "peers cluster\n    peer other 127.0.0.1:10001");
    await buildWorkspace();
    expect(
      computeDiagnostics(
        createDocument("peers cluster\n    peer other 127.0.0.1:10001", "file:///repo/peers.cfg"),
        bundle.schema,
        {
          unusedSymbols: false,
          missingReferences: false,
        },
      ).some((diag) => diag.code === "incomplete-peers"),
    ).toBe(true);

    setMockWorkspaceFile("file:///repo/other.cfg", "global\n    localpeer other");
    await buildWorkspace();
    expect(
      computeDiagnostics(
        createDocument("peers cluster\n    peer other 127.0.0.1:10001", "file:///repo/peers.cfg"),
        bundle.schema,
        {
          unusedSymbols: false,
          missingReferences: false,
        },
      ).some((diag) => diag.code === "incomplete-peers"),
    ).toBe(false);
  });

  it("covers tracker, inheritance, and quick-fix edge cases", () => {
    expect(
      codes(
        [
          "defaults",
          "    option httpchk",
          "    no option httpchk",
          "    log",
          "backend api",
          "    timeout connect 5s",
          "    timeout server 30s",
          "    server s1 127.0.0.1:80",
        ].join("\n"),
      ),
    ).not.toContain("unused-http-check");
    expect(
      codes("frontend web\n    bind :80\n    timeout client 30s\n    log\n    log-format %ci"),
    ).not.toContain("log-format-no-log");
    expect(
      codes(
        [
          "frontend web",
          "    bind :80",
          "    mode http",
          "    timeout client 30s",
          ".if unknown",
          "    timeout http-request 5s",
          ".endif",
        ].join("\n"),
      ),
    ).not.toContain("missing-http-request-timeout");
    expect(
      codes(
        [
          "frontend web",
          "    bind :80",
          "    timeout client 30s",
          ".if unknown",
          "    log global",
          ".endif",
          "    log-format %ci",
        ].join("\n"),
      ),
    ).not.toContain("log-format-no-log");
    expect(codes("defaults web\ndefaults web\nfrontend a from web\nfrontend b")).not.toContain(
      "mixed-defaults-use",
    );
    expect(codes("defaults web from\nfrontend a from web")).not.toContain("mixed-defaults-use");
    expect(
      codes("backend api\n    option http-check send-state\n    server s1 127.0.0.1:80"),
    ).not.toContain("unused-http-check");
    expect(
      codes(
        [
          "defaults",
          "    http-check connect",
          "backend api",
          "    timeout connect 5s",
          "    timeout server 30s",
          "    server s1 127.0.0.1:80",
        ].join("\n"),
      ),
    ).not.toContain("unused-http-check");
    expect(
      diagnosticsFor(
        [
          "defaults",
          "    timeout connect 5s",
          "    timeout server 30s",
          "    http-check connect",
          "backend api",
          "    server s1 127.0.0.1:80",
        ].join("\n"),
      ).some((diag) => diag.code === "unused-http-check" && diag.range.start.line === 4),
    ).toBe(false);
    expect(codes(["defaults", "    http-check connect", "backend api"].join("\n"))).not.toContain(
      "unused-http-check",
    );
    expect(codes(["defaults", "    tcp-check connect", "backend api"].join("\n"))).not.toContain(
      "unused-tcp-check",
    );
    expect(
      codes("frontend web\n    bind :80\n    timeout client 30s\n    http-check connect"),
    ).not.toContain("unused-http-check");
    expect(codes("frontend web # haproxy: ignore=missing-timeout\n    bind :80")).not.toContain(
      "missing-timeout",
    );
    expect(codes("defaults base\ndefaults base\nfrontend a from base\nfrontend b")).not.toContain(
      "mixed-defaults-use",
    );
    expect(
      codes("defaults base\ndefaults base\ndefaults web from base\nfrontend a from web"),
    ).not.toContain("mixed-defaults-use");
    expect(codes("frontend a from\n    bind :80")).not.toContain("mixed-defaults-use");

    // Older packs still expose the legacy inherited-rule diagnostic.
    const legacy = structuredClone(bundle.schema);
    delete legacy.validation_rules.check_dependencies;
    const inheritedCheck = createDocument(
      "defaults\n    http-check connect\nbackend api\n    timeout connect 5s\n    timeout server 30s\n    server s1 127.0.0.1:80",
    );
    const inheritedDiag = computeDiagnostics(inheritedCheck, legacy, {
      unusedSymbols: false,
      missingReferences: false,
    }).find((diag) => diag.code === "unused-http-check" && diag.range.start.line === 2);
    const inheritedActions = provideCompletenessCodeActions({
      document: inheritedCheck,
      context: {
        diagnostics: inheritedDiag ? [inheritedDiag] : [],
        only: undefined,
        triggerKind: 1,
      },
      schema: legacy,
      languageData: bundle.languageData,
      maxSymbolLines: 4000,
    });
    expect(applyAction(inheritedCheck.getText(), inheritedActions[0])).toContain(
      "defaults\n    option httpchk",
    );

    const namedParent = createDocument("defaults web\n    mode http\nfrontend www\n    bind :80");
    const namedDiag = computeDiagnostics(namedParent, bundle.schema, {
      unusedSymbols: false,
      missingReferences: false,
    }).find((diag) => diag.code === "missing-timeout");
    expect(
      provideCompletenessCodeActions({
        document: namedParent,
        context: { diagnostics: namedDiag ? [namedDiag] : [], only: undefined, triggerKind: 1 },
        schema: bundle.schema,
        languageData: bundle.languageData,
        maxSymbolLines: 4000,
      }).some((action) => action.title === "Add missing timeouts to defaults web"),
    ).toBe(true);

    const unnamed = createDocument("defaults\n    mode http\nfrontend web\n    bind :80");
    const unnamedDiag = computeDiagnostics(unnamed, bundle.schema, {
      unusedSymbols: false,
      missingReferences: false,
    }).find((diag) => diag.code === "missing-timeout");
    expect(
      provideCompletenessCodeActions({
        document: unnamed,
        context: { diagnostics: unnamedDiag ? [unnamedDiag] : [], only: undefined, triggerKind: 1 },
        schema: bundle.schema,
        languageData: bundle.languageData,
        maxSymbolLines: 4000,
      }).some((action) => action.title === "Add missing timeouts to defaults"),
    ).toBe(true);

    const inactiveServer = createDocument(
      "backend api\n.if FALSE\n    timeout connect 1s\n.endif\n    server s1 127.0.0.1:80",
    );
    const inactiveDiag = computeDiagnostics(inactiveServer, bundle.schema, {
      unusedSymbols: false,
      missingReferences: false,
    }).find((diag) => diag.code === "missing-timeout");
    expect(
      provideCompletenessCodeActions({
        document: inactiveServer,
        context: {
          diagnostics: inactiveDiag ? [inactiveDiag] : [],
          only: undefined,
          triggerKind: 1,
        },
        schema: bundle.schema,
        languageData: bundle.languageData,
        maxSymbolLines: 4000,
      }).some((action) => action.title.includes("this section")),
    ).toBe(true);

    const beforeSection = makeDiagnostic(
      new vscode.Range(0, 0, 0, 1),
      "unused",
      vscode.DiagnosticSeverity.Warning,
      "unused-http-check",
    );
    expect(
      provideCompletenessCodeActions({
        document: createDocument("# comment\nbackend api\n    http-check connect"),
        context: { diagnostics: [beforeSection], only: undefined, triggerKind: 1 },
        schema: bundle.schema,
        languageData: bundle.languageData,
        maxSymbolLines: 4000,
      }),
    ).toEqual([]);

    const logBefore = makeDiagnostic(
      new vscode.Range(0, 0, 0, 1),
      "log",
      vscode.DiagnosticSeverity.Warning,
      "log-format-no-log",
    );
    const otherLog = makeDiagnostic(
      new vscode.Range(2, 0, 2, 12),
      "timeout",
      vscode.DiagnosticSeverity.Warning,
      "missing-timeout",
    );
    provideCompletenessCodeActions({
      document: createDocument(
        "# comment\nglobal\n    log stdout\nfrontend web\n    bind :80\n    timeout client 30s\n    log-format %ci",
      ),
      context: { diagnostics: [logBefore, otherLog], only: undefined, triggerKind: 1 },
      schema: bundle.schema,
      languageData: bundle.languageData,
      maxSymbolLines: 4000,
    });

    const defaultsDoc = createDocument("defaults\n    mode http");
    const incompleteIndex = {
      incomplete: true,
      documents: new Map([[workspaceUriKey(defaultsDoc.uri), {}]]),
    } as unknown as WorkspaceSymbolIndex;
    expect(
      resolvedSettingsForSection(
        defaultsDoc.uri,
        getDocumentAnalysis(defaultsDoc, bundle.schema),
        0,
        incompleteIndex,
      )?.resolved,
    ).toBe(true);

    const analysisDoc = createDocument("frontend web\n    bind :80");
    const analysis = getDocumentAnalysis(analysisDoc, bundle.schema);
    expect(resolvedSettingsForSection(analysisDoc.uri, analysis, 1, null)).toBeNull();
    expect(
      inheritedSettingsForSection(
        analysisDoc.uri,
        getDocumentAnalysis(
          createDocument("global\n    timeout client 5s\nfrontend web\n    bind :80"),
          bundle.schema,
        ),
        2,
        null,
      ),
    ).toEqual([]);
    expect(
      inheritedSettingsForSection(
        analysisDoc.uri,
        getDocumentAnalysis(
          createDocument("defaults\n    mode ftp\n    timeout client\nfrontend web"),
          bundle.schema,
        ),
        2,
        null,
      ),
    ).toEqual([]);

    const blankBody = createDocument("frontend web\n\nbackend api");
    const blankDiag = computeDiagnostics(blankBody, bundle.schema, {
      unusedSymbols: false,
      missingReferences: false,
    }).find((diag) => diag.code === "missing-timeout" && diag.range.start.line === 0);
    const blankActions = provideCompletenessCodeActions({
      document: blankBody,
      context: { diagnostics: blankDiag ? [blankDiag] : [], only: undefined, triggerKind: 1 },
      schema: bundle.schema,
      languageData: bundle.languageData,
      maxSymbolLines: 4000,
    });
    expect(blankActions.length).toBeGreaterThan(0);

    const globalOnly = createDocument("global\n    maxconn 10\nfrontend web");
    const globalDiag = computeDiagnostics(globalOnly, bundle.schema, {
      unusedSymbols: false,
      missingReferences: false,
    }).find((diag) => diag.code === "missing-timeout");
    expect(
      provideCompletenessCodeActions({
        document: globalOnly,
        context: { diagnostics: globalDiag ? [globalDiag] : [], only: undefined, triggerKind: 1 },
        schema: bundle.schema,
        languageData: bundle.languageData,
        maxSymbolLines: 4000,
      }).some((action) => action.title.includes("Create defaults")),
    ).toBe(true);

    const noNewline = createDocument("frontend web");
    const noNewlineDiag = computeDiagnostics(noNewline, bundle.schema, {
      unusedSymbols: false,
      missingReferences: false,
    }).find((diag) => diag.code === "missing-timeout");
    provideCompletenessCodeActions({
      document: noNewline,
      context: {
        diagnostics: noNewlineDiag ? [noNewlineDiag] : [],
        only: undefined,
        triggerKind: 1,
      },
      schema: bundle.schema,
      languageData: bundle.languageData,
      maxSymbolLines: 4000,
    });

    const trailing = createDocument("frontend web\n");
    const trailingDiag = computeDiagnostics(trailing, bundle.schema, {
      unusedSymbols: false,
      missingReferences: false,
    }).find((diag) => diag.code === "missing-timeout");
    provideCompletenessCodeActions({
      document: trailing,
      context: { diagnostics: trailingDiag ? [trailingDiag] : [], only: undefined, triggerKind: 1 },
      schema: bundle.schema,
      languageData: bundle.languageData,
      maxSymbolLines: 4000,
    });

    const repaired = createDocument(
      "defaults\n    timeout client 30s\nfrontend web\n    bind :80\n    timeout client 30s",
    );
    const stale = makeDiagnostic(
      new vscode.Range(2, 0, 2, 12),
      "frontend 'web' has no timeout client. HAProxy treats a missing timeout as infinite.",
      vscode.DiagnosticSeverity.Warning,
      "missing-timeout",
    );
    expect(
      provideCompletenessCodeActions({
        document: repaired,
        context: { diagnostics: [stale], only: undefined, triggerKind: 1 },
        schema: bundle.schema,
        languageData: bundle.languageData,
        maxSymbolLines: 4000,
      }),
    ).toEqual([]);

    const bodyLine = makeDiagnostic(
      new vscode.Range(1, 0, 1, 4),
      "missing",
      vscode.DiagnosticSeverity.Warning,
      "missing-timeout",
    );
    expect(
      provideCompletenessCodeActions({
        document: createDocument("frontend web\n    bind :80"),
        context: { diagnostics: [bodyLine], only: undefined, triggerKind: 1 },
        schema: bundle.schema,
        languageData: bundle.languageData,
        maxSymbolLines: 4000,
      }),
    ).toEqual([]);

    expect(
      provideCompletenessCodeActions({
        document: createDocument("frontend web"),
        context: { diagnostics: [stale], only: undefined, triggerKind: 1 },
        maxSymbolLines: 4000,
      }),
    ).toEqual([]);

    const mixedDoc = createDocument("defaults web\nfrontend a from web\nfrontend b");
    const mixedOnFrom = makeDiagnostic(
      new vscode.Range(1, 0, 1, 18),
      "defaults section 'web' is explicitly referenced by another proxy and implicitly used here.",
      vscode.DiagnosticSeverity.Warning,
      "mixed-defaults-use",
    );
    const mixedBad = makeDiagnostic(
      new vscode.Range(2, 0, 2, 10),
      "mixed defaults",
      vscode.DiagnosticSeverity.Warning,
      "mixed-defaults-use",
    );
    expect(
      provideCompletenessCodeActions({
        document: mixedDoc,
        context: { diagnostics: [mixedOnFrom, mixedBad], only: undefined, triggerKind: 1 },
        schema: bundle.schema,
        languageData: bundle.languageData,
        maxSymbolLines: 4000,
      }),
    ).toEqual([]);

    const checkOnHeader = makeDiagnostic(
      new vscode.Range(0, 0, 0, 7),
      "unused",
      vscode.DiagnosticSeverity.Warning,
      "unused-http-check",
    );
    provideCompletenessCodeActions({
      document: createDocument("backend api\n    http-check connect"),
      context: { diagnostics: [checkOnHeader], only: undefined, triggerKind: 1 },
      schema: bundle.schema,
      languageData: bundle.languageData,
      maxSymbolLines: 4000,
    });

    const logNoGlobal = createDocument(
      "frontend web\n    bind :80\n    timeout client 30s\n    log-format %ci",
    );
    const logDiag = computeDiagnostics(logNoGlobal, bundle.schema, {
      unusedSymbols: false,
      missingReferences: false,
    }).find((diag) => diag.code === "log-format-no-log");
    expect(
      provideCompletenessCodeActions({
        document: logNoGlobal,
        context: { diagnostics: logDiag ? [logDiag] : [], only: undefined, triggerKind: 1 },
        schema: bundle.schema,
        languageData: bundle.languageData,
        maxSymbolLines: 4000,
      }).some((action) => action.title.includes("log global")),
    ).toBe(false);
  });

  it("offers only a local timeout fix when defaults live in another file", async () => {
    const defaultsUri = "file:///repo/defaults.cfg";
    const frontendUri = "file:///repo/web.cfg";
    const config = "frontend web\n    bind :80";
    setMockWorkspaceFile(defaultsUri, "defaults\n    mode http");
    setMockWorkspaceFile(frontendUri, config);
    await buildWorkspace();
    const document = createDocument(config, frontendUri);
    const diagnostic = computeDiagnostics(document, bundle.schema, {
      unusedSymbols: false,
      missingReferences: false,
    }).find((diag) => diag.code === "missing-timeout");
    const actions = provideCompletenessCodeActions({
      document,
      context: { diagnostics: diagnostic ? [diagnostic] : [], only: undefined, triggerKind: 1 },
      schema: bundle.schema,
      languageData: bundle.languageData,
      maxSymbolLines: 4000,
    });
    expect(actions.map((action) => action.title)).toEqual(["Add missing timeouts to this section"]);
  });
});
