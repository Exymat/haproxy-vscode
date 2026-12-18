import { computeDiagnostics } from "../../../src/diagnostics";
import { duplicateSectionDiagnostics } from "../../../src/diagnostics/duplicateSymbolDiagnostics";
import { proxyNameCollisionDiagnostics } from "../../../src/diagnostics/proxyNameCollisionDiagnostics";
import { getParsedDocument } from "../../../src/parser/parseCache";
import { sectionHeaderSet } from "../../../src/schema/layout";
import { buildWorkspaceSymbolIndexFromOpenDocuments } from "../../../src/symbolIndex";
import type { HaproxySchema } from "../../../src/schema/types";
import type { WorkspaceSymbolIndex } from "../../../src/symbolIndex";
import { createDocument } from "../../helpers/document";
import { formatDiagnosticCode } from "../../helpers/diagnosticFormat";
import { mockTextDocuments, setMockWorkspaceFile } from "../../helpers/vscode";
import * as vscode from "vscode";

import {
  buildWorkspace,
  schema,
  setupWorkspaceSymbolIndexTests,
} from "../workspaceSymbolIndex/helpers";

function withVersion(version: string): HaproxySchema {
  return { ...schema, version };
}

function indexed(contents: Array<{ uri: string; text: string }>) {
  const documents = contents.map((entry) => createDocument(entry.text, entry.uri));
  const workspaceIndex = buildWorkspaceSymbolIndexFromOpenDocuments(documents, schema, 4000);
  return { documents, workspaceIndex };
}

function collisions(
  document: ReturnType<typeof createDocument>,
  workspaceIndex: WorkspaceSymbolIndex | null,
  activeSchema: HaproxySchema = schema,
) {
  return proxyNameCollisionDiagnostics(document, workspaceIndex, activeSchema);
}

describe("proxy name collision diagnostics", () => {
  it("is silent before HAProxy 3.2 and when the file is not indexed", () => {
    const { documents, workspaceIndex } = indexed([
      { uri: "file:///pair.cfg", text: "frontend web\nbackend web" },
    ]);
    const [document] = documents;

    expect(collisions(document, workspaceIndex, withVersion("3.0"))).toEqual([]);
    expect(collisions(document, workspaceIndex, withVersion("2.8"))).toEqual([]);
    expect(collisions(document, workspaceIndex, withVersion("nope"))).toEqual([]);
    expect(collisions(document, null, schema)).toEqual([]);

    const other = createDocument("frontend web\nbackend web", "file:///other.cfg");
    expect(collisions(other, workspaceIndex, schema)).toEqual([]);
  });

  it("warns on 3.2 and 3.2r1 and errors from 3.3", () => {
    const { documents, workspaceIndex } = indexed([
      { uri: "file:///pair.cfg", text: "frontend web\nbackend web" },
    ]);
    const [document] = documents;

    const warning = collisions(document, workspaceIndex, withVersion("3.2"));
    expect(warning).toHaveLength(2);
    expect(warning[0]?.severity).toBe(vscode.DiagnosticSeverity.Warning);
    expect(warning[0]?.message).toBe(
      "frontend 'web' has the same name as backend 'web'. This will not be supported in HAProxy 3.3.",
    );
    expect(warning[1]?.message).toBe(
      "backend 'web' has the same name as frontend 'web'. This will not be supported in HAProxy 3.3.",
    );
    expect(warning[0]?.message).not.toContain("in this file");

    const hapeeWarning = collisions(document, workspaceIndex, withVersion("3.2r1"));
    expect(hapeeWarning[0]?.severity).toBe(vscode.DiagnosticSeverity.Warning);

    const error = collisions(document, workspaceIndex, schema);
    expect(error[0]?.severity).toBe(vscode.DiagnosticSeverity.Error);
    expect(formatDiagnosticCode(error[0]?.code)).toBe("proxy-name-collision");
    expect(error[0]?.message).toContain("This is no longer supported as of HAProxy 3.3.");
    expect(error[0]?.relatedInformation?.[0]?.message).toBe("backend 'web'");
    expect(error[0]?.relatedInformation?.[0]?.location.range.start.line).toBe(1);
    expect(error[1]?.relatedInformation?.[0]?.message).toBe("frontend 'web'");

    expect(collisions(document, workspaceIndex, withVersion("3.4r1"))[0]?.severity).toBe(
      vscode.DiagnosticSeverity.Error,
    );
    expect(collisions(document, workspaceIndex, withVersion("4.0"))[0]?.severity).toBe(
      vscode.DiagnosticSeverity.Error,
    );
  });

  it("ignores listen-only overlap, duplicate caches, and same-capability proxies", () => {
    const text = [
      "cache shared",
      "cache shared",
      "frontend onlyfe",
      "frontend onlyfe",
      "backend onlybe",
      "backend onlybe",
      "listen lone",
      "frontend shared",
      "listen shared",
    ].join("\n");
    const { documents, workspaceIndex } = indexed([{ uri: "file:///mixed.cfg", text }]);
    const [document] = documents;

    expect(collisions(document, workspaceIndex)).toEqual([]);
    const duplicates = duplicateSectionDiagnostics(
      document,
      getParsedDocument(document, { sectionHeaders: sectionHeaderSet(schema) }),
      workspaceIndex,
      schema,
    );
    expect(duplicates.some((diagnostic) => diagnostic.range.start.line === 8)).toBe(true);
  });

  it("reports frontend and backend lines when a listen also shares the name", () => {
    const text = "frontend shared\nbackend shared\nlisten shared";
    const { documents, workspaceIndex } = indexed([{ uri: "file:///all.cfg", text }]);
    const diagnostics = collisions(documents[0], workspaceIndex);

    expect(diagnostics.map((diagnostic) => diagnostic.range.start.line)).toEqual([0, 1]);
    expect(diagnostics.every((diagnostic) => diagnostic.range.start.line !== 2)).toBe(true);
  });

  it("describes collisions that live in other workspace files and skips a repeated site", () => {
    const { documents, workspaceIndex } = indexed([
      { uri: "file:///front.cfg", text: "frontend web" },
      { uri: "file:///back-a.cfg", text: "backend web" },
      { uri: "file:///back-b.cfg", text: "backend web" },
    ]);
    const defs = workspaceIndex.definitions.get("proxy-section:web");
    defs?.push({ ...defs[0], proxyCapabilities: undefined });
    defs?.push(defs[0]);

    const frontend = collisions(documents[0], workspaceIndex);
    expect(frontend).toHaveLength(1);
    expect(frontend[0]?.message).toContain("in 2 other workspace files");

    const backend = collisions(documents[1], workspaceIndex);
    expect(backend).toHaveLength(1);
    expect(backend[0]?.message).toContain("in another workspace file");
    expect(backend[0]?.message).not.toContain("2 other");
  });

  it("warns on 3.2 and errors on 3.4 when defaults share a proxy name", () => {
    const { documents, workspaceIndex } = indexed([
      { uri: "file:///defaults.cfg", text: "defaults web\nfrontend web\nlisten api\ndefaults api" },
    ]);
    const [document] = documents;

    expect(collisions(document, workspaceIndex, withVersion("3.0"))).toEqual([]);

    const warning = collisions(document, workspaceIndex, withVersion("3.2"));
    expect(warning.map((diagnostic) => diagnostic.range.start.line).sort()).toEqual([0, 1, 2, 3]);
    expect(
      warning.every((diagnostic) => diagnostic.severity === vscode.DiagnosticSeverity.Warning),
    ).toBe(true);
    expect(warning.some((diagnostic) => diagnostic.message.includes("defaults 'web'"))).toBe(true);
    expect(warning.some((diagnostic) => diagnostic.message.includes("listen 'api'"))).toBe(true);

    const error = collisions(document, workspaceIndex, schema);
    expect(error[0]?.severity).toBe(vscode.DiagnosticSeverity.Error);
  });

  it("errors when log-forward shares a proxy name and warns against named defaults", () => {
    const proxyClash = indexed([{ uri: "file:///log.cfg", text: "frontend web\nlog-forward web" }]);
    const proxyDiagnostics = collisions(
      proxyClash.documents[0],
      proxyClash.workspaceIndex,
      withVersion("3.0"),
    );
    expect(proxyDiagnostics).toHaveLength(2);
    expect(proxyDiagnostics[0]?.severity).toBe(vscode.DiagnosticSeverity.Error);

    const defaultsClash = indexed([
      { uri: "file:///log-defaults.cfg", text: "defaults shared\nlog-forward shared" },
    ]);
    expect(
      collisions(defaultsClash.documents[0], defaultsClash.workspaceIndex, withVersion("3.0")),
    ).toEqual([]);
    const warning = collisions(defaultsClash.documents[0], defaultsClash.workspaceIndex, schema);
    expect(warning).toHaveLength(2);
    expect(
      warning.every((diagnostic) => diagnostic.severity === vscode.DiagnosticSeverity.Warning),
    ).toBe(true);
  });

  it("labels a colliding proxy that is neither frontend, backend, nor listen", () => {
    const { documents, workspaceIndex } = indexed([
      { uri: "file:///proxy-label.cfg", text: "defaults web\nfrontend web" },
    ]);
    const defs = workspaceIndex.definitions.get("proxy-section:web");
    if (defs?.[0]) {
      defs[0] = { ...defs[0], proxyCapabilities: undefined };
    }

    const diagnostics = collisions(documents[0], workspaceIndex, schema);
    expect(diagnostics.some((diagnostic) => diagnostic.message.includes("proxy 'web'"))).toBe(true);
  });
});

describe("proxy name collision diagnostics from the workspace index", () => {
  setupWorkspaceSymbolIndexTests();

  it("reports the error through computeDiagnostics on HAProxy 3.4", async () => {
    const document = createDocument("frontend web\nbackend web", "file:///web.cfg");
    setMockWorkspaceFile("file:///web.cfg", document.getText());
    mockTextDocuments.push(document as never);
    await buildWorkspace();

    const diagnostics = computeDiagnostics(document, schema, {
      unusedSymbols: false,
      missingReferences: true,
      maxSymbolLines: 4000,
    });
    const reported = diagnostics.filter(
      (diagnostic) => formatDiagnosticCode(diagnostic.code) === "proxy-name-collision",
    );
    expect(reported).toHaveLength(2);
    expect(reported[0]?.severity).toBe(vscode.DiagnosticSeverity.Error);
  });
});
