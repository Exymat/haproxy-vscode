import { describe, expect, it } from "vitest";
import * as vscode from "vscode";

import { deleteLineRange } from "../../../src/diagnostics/codeActions/helpers";
import { createDocument } from "../../helpers/document";

function throwingDocument(content: string) {
  const document = createDocument(content);
  const original = document.lineAt.bind(document);
  document.lineAt = ((line: number) => {
    if (line < 0 || line >= document.lineCount) {
      throw new Error(`Invalid line ${line}`);
    }
    return original(line);
  }) as typeof document.lineAt;
  return document;
}

describe("deleteLineRange", () => {
  it("deletes a middle line by consuming its trailing newline", () => {
    const document = throwingDocument("one\ntwo\nthree");
    const range = deleteLineRange(document, 1);

    expect(range).toEqual(new vscode.Range(1, 0, 2, 0));
  });

  it("deletes the last line by consuming the preceding newline", () => {
    const document = throwingDocument("one\ntwo");
    const range = deleteLineRange(document, 1);

    expect(range).toEqual(new vscode.Range(0, 3, 1, 3));
  });

  it("deletes the only line in a single-line document without reading a previous line", () => {
    const document = throwingDocument("server s1 127.0.0.1:80");
    const range = deleteLineRange(document, 0);

    expect(range).toEqual(new vscode.Range(0, 0, 0, "server s1 127.0.0.1:80".length));
  });
});
