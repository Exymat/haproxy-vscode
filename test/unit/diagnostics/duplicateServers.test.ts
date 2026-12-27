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
  it.each([
    ["web 1-3", "server-template web 4-6", false],
    ["web 1-3", "server-template web 3-5", true],
    ["web 3", "server web2", true],
    ["web 3", "server web", false],
    ["web 0-2", "server web0", true],
    ["web 2", "server web02", false],
    ["web 10-19", "server-template web1 2-5", true],
    ["web 1-2147483647", "server web2147483647", true],
    ["web invalid", "server web1", false],
    ["web", "server web1", false],
    ["web 5-2", "server web2", false],
    ["web 2", "server-template api 1-3", false],
    ["web 1-100", "server-template web02 1-3", false],
    ["web 0-0", "server-template web 0-0", true],
    ["web 1-99", "server-template webx 1-2", false],
  ] as const)("checks generated names for %s and %s", (template, other, collision) => {
    const content = `backend b\n  server-template ${template} 127.0.0.1:80\n  ${other} 127.0.0.1:81`;
    expect(codes(content).includes("duplicate-server")).toBe(collision);
  });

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
