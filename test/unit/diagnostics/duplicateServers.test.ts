import { describe, expect, it } from "vitest";

import { computeDiagnostics } from "../../../src/diagnostics";
import {
  branchKeysCanCoexist,
  duplicateServerDiagnostics,
} from "../../../src/diagnostics/versioned/duplicateServers";
import { parseDocument } from "../../helpers/parse";
import { createDocument } from "../../helpers/document";
import { formatDiagnosticCode } from "../../helpers/diagnosticFormat";
import { loadSchemaBundle } from "../../helpers/schema";

const bundle = loadSchemaBundle("3.4");

function codes(text: string): string[] {
  return computeDiagnostics(createDocument(text), bundle.schema, {
    languageData: bundle.languageData,
    unusedSymbols: false,
    missingReferences: false,
  }).map((diagnostic) => formatDiagnosticCode(diagnostic.code));
}

describe("duplicateServers", () => {
  it("reports duplicate servers that can coexist across conditional branches", () => {
    expect(
      codes(
        [
          "backend api",
          "    .if TRUE",
          "    server s1 127.0.0.1:80",
          "    .endif",
          "    server s1 127.0.0.1:81",
        ].join("\n"),
      ),
    ).toContain("duplicate-server");
    expect(
      codes(
        [
          "backend api",
          "    server s1 127.0.0.1:80",
          "    .if defined(FOO)",
          "    server s1 127.0.0.1:81",
          "    .endif",
        ].join("\n"),
      ),
    ).toContain("duplicate-server");
    expect(
      codes(
        [
          "backend api",
          "    .if TRUE",
          "    server s1 127.0.0.1:80",
          "    .endif",
          "    .if TRUE",
          "    server s1 127.0.0.1:81",
          "    .endif",
        ].join("\n"),
      ),
    ).toContain("duplicate-server");
    expect(
      codes(
        [
          "backend api",
          "    .if defined(FOO)",
          "    server s1 127.0.0.1:80",
          "    .else",
          "    server s1 127.0.0.1:81",
          "    .endif",
        ].join("\n"),
      ),
    ).not.toContain("duplicate-server");
  });

  it("treats exclusive and nested branch keys correctly", () => {
    expect(branchKeysCanCoexist("", "0:0")).toBe(true);
    expect(branchKeysCanCoexist("0:0", "0:else")).toBe(false);
    expect(branchKeysCanCoexist("0:0/1:0", "0:0/1:else")).toBe(false);
    expect(branchKeysCanCoexist("0:0", "1:0")).toBe(true);
  });

  it("does not flag duplicate servers in mutually exclusive unknown branches", () => {
    const document = createDocument(
      [
        "backend api",
        "    .if defined(FOO)",
        "    server s1 127.0.0.1:80",
        "    .else",
        "    server s1 127.0.0.1:81",
        "    .endif",
      ].join("\n"),
    );
    expect(
      duplicateServerDiagnostics(document, parseDocument(document, "3.4"), bundle.schema),
    ).toEqual([]);
  });

  it("does not flag duplicate servers across elif arms", () => {
    const document = createDocument(
      [
        "backend api",
        "    .if defined(FOO)",
        "    server s1 127.0.0.1:80",
        "    .elif defined(BAR)",
        "    server s1 127.0.0.1:81",
        "    .endif",
      ].join("\n"),
    );
    expect(
      duplicateServerDiagnostics(document, parseDocument(document, "3.4"), bundle.schema),
    ).toEqual([]);
  });
});
