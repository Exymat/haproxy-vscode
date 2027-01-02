import * as assert from "node:assert";
import * as vscode from "vscode";

import {
  ensureHaproxyVersion,
  formatDocumentContent,
  NAVIGATION_CONFIG,
  openHaproxyDocument,
  resetHaproxySettings,
  updateHaproxySetting,
  waitForDiagnosticCode,
  waitForSchemaDiagnostics,
} from "./helpers";
import { formatDiagnosticCode } from "../../helpers/diagnosticFormat";

suite("Provider command smoke", () => {
  suiteSetup(async function () {
    this.timeout(30000);
    await resetHaproxySettings();
    await ensureHaproxyVersion("3.2");
  });

  suiteTeardown(async () => {
    await resetHaproxySettings();
  });

  test("outline and folding providers are reachable through VS Code commands", async () => {
    const doc = await openHaproxyDocument(NAVIGATION_CONFIG);

    const symbols = await vscode.commands.executeCommand<
      Array<vscode.DocumentSymbol | vscode.SymbolInformation>
    >("vscode.executeDocumentSymbolProvider", doc.uri);
    assert.ok(symbols && symbols.length >= 3, "Expected section symbols");
    assert.deepStrictEqual(
      symbols.slice(0, 3).map((symbol) => symbol.name),
      ["defaults profile_default", "frontend web from profile_default", "backend api"],
    );

    const ranges = await vscode.commands.executeCommand<vscode.FoldingRange[]>(
      "vscode.executeFoldingRangeProvider",
      doc.uri,
    );
    assert.ok(ranges && ranges.length >= 3, "Expected folding ranges");
    assert.ok(ranges.some((range) => range.start === 0 && range.end === 1));
    assert.ok(ranges.some((range) => range.start === 2 && range.end === 5));
    assert.ok(ranges.some((range) => range.start === 6 && range.end === 8));
  });

  test("formatting settings flow through the registered format provider", async () => {
    await updateHaproxySetting("format.enabled", true);
    await updateHaproxySetting("format.indent", "tab");

    const formatted = await formatDocumentContent("frontend web\n      bind :443 # keep comment\n");
    assert.strictEqual(formatted, "frontend web\n\tbind :443 # keep comment\n");
  });

  test("editor Go to Definition command navigates within an open document", async () => {
    const doc = await openHaproxyDocument(NAVIGATION_CONFIG);
    const editor = await vscode.window.showTextDocument(doc);
    const refPosition = new vscode.Position(5, "    use_backend ".length + 1);
    editor.selection = new vscode.Selection(refPosition, refPosition);

    await vscode.commands.executeCommand("editor.action.revealDefinition");

    const active = vscode.window.activeTextEditor;
    assert.ok(active, "Expected an active editor after Go to Definition");
    assert.strictEqual(active.document.uri.toString(), doc.uri.toString());
    assert.strictEqual(active.selection.active.line, 6);
    assert.strictEqual(active.selection.active.character, "backend ".length);
  });

  test("offers only valid redirect codes and highlights invalid ones", async () => {
    await ensureHaproxyVersion("3.4");
    const line = "  http-request redirect scheme https code 306 if TRUE";
    const doc = await openHaproxyDocument("backend b\n  mode http\n" + line + "\n");
    const diagnostics = await waitForDiagnosticCode(doc.uri, "invalid-value");
    const invalid = diagnostics.filter((d) => formatDiagnosticCode(d.code) === "invalid-value");
    assert.deepStrictEqual(
      invalid.map((d) => doc.getText(d.range)),
      ["306"],
    );
    const choices = await vscode.commands.executeCommand<vscode.CompletionList>(
      "vscode.executeCompletionItemProvider",
      doc.uri,
      new vscode.Position(2, line.indexOf("306") + 2),
    );
    const labels = choices.items.map((item) =>
      typeof item.label === "string" ? item.label : item.label.label,
    );
    assert.ok(
      labels.includes("308") && labels.includes("301") && !labels.includes("306"),
      labels.join(", "),
    );
  });

  test("repeated http-check send headers agree across providers", async () => {
    await ensureHaproxyVersion("3.4");
    const prefix = "defaults\n  option httpchk\nbackend b\n    http-check send hdr Host api hdr ";
    const partial = `${prefix}Ac\n`;
    let doc = await openHaproxyDocument(partial);
    const line = 3;
    const partialText = partial.split("\n")[line];
    const partialItems = await vscode.commands.executeCommand<vscode.CompletionList>(
      "vscode.executeCompletionItemProvider",
      doc.uri,
      new vscode.Position(line, partialText.length),
    );
    const partialLabels = (partialItems?.items ?? []).map((item) =>
      typeof item.label === "string" ? item.label : item.label.label,
    );
    assert.ok(partialLabels.includes("Accept"), partialLabels.join(", "));

    const incomplete = `${prefix}Accept\n`;
    doc = await openHaproxyDocument(incomplete);
    const text = incomplete.split("\n")[line];
    const diagnostics = await waitForDiagnosticCode(doc.uri, "missing-argument");
    const missing = diagnostics.filter(
      (entry) => formatDiagnosticCode(entry.code) === "missing-argument",
    );
    assert.strictEqual(
      missing.length,
      1,
      diagnostics.map((entry) => formatDiagnosticCode(entry.code)).join(", "),
    );
    assert.strictEqual(missing[0].range.start.character, text.lastIndexOf("Accept"));
    assert.strictEqual(
      missing[0].range.end.character,
      text.lastIndexOf("Accept") + "Accept".length,
    );

    const completions = await vscode.commands.executeCommand<vscode.CompletionList>(
      "vscode.executeCompletionItemProvider",
      doc.uri,
      new vscode.Position(line, text.length),
    );
    const labels = (completions?.items ?? []).map((item) =>
      typeof item.label === "string" ? item.label : item.label.label,
    );
    assert.ok(!labels.includes("hdr"), labels.join(", "));
    assert.ok(!labels.includes("meth"), labels.join(", "));

    const nameAt = text.lastIndexOf("Accept");
    const hovers = await vscode.commands.executeCommand<vscode.Hover[]>(
      "vscode.executeHoverProvider",
      doc.uri,
      new vscode.Position(line, nameAt),
    );
    const hover = hovers
      .flatMap((entry) => entry.contents)
      .map((entry) => (typeof entry === "string" ? entry : entry.value))
      .join("\n");
    assert.match(hover, /Header name/);
    assert.strictEqual(hovers[0]?.range?.start.character, nameAt);
    assert.strictEqual(hovers[0]?.range?.end.character, nameAt + "Accept".length);

    const insideEnd = await vscode.commands.executeCommand<vscode.SignatureHelp>(
      "vscode.executeSignatureHelpProvider",
      doc.uri,
      new vscode.Position(line, text.length),
    );
    assert.strictEqual(insideEnd?.activeParameter, 0);

    const insideName = await vscode.commands.executeCommand<vscode.SignatureHelp>(
      "vscode.executeSignatureHelpProvider",
      doc.uri,
      new vscode.Position(line, nameAt),
    );
    assert.strictEqual(insideName?.activeParameter, 0);

    const afterAccept = `${prefix}Accept \n`;
    doc = await openHaproxyDocument(afterAccept);
    const afterText = afterAccept.split("\n")[line];
    const signature = await vscode.commands.executeCommand<vscode.SignatureHelp>(
      "vscode.executeSignatureHelpProvider",
      doc.uri,
      new vscode.Position(line, afterText.length),
    );
    assert.ok(signature && signature.signatures.length > 0, "Expected signature help");
    assert.match(signature.signatures[0].label, /hdr/);
    assert.strictEqual(signature.signatures[0].parameters.length, 2);
    assert.strictEqual(signature.activeParameter, 1);

    doc = await openHaproxyDocument(`${incomplete.trimEnd()} application/json\n`);
    const completed = await waitForSchemaDiagnostics(doc.uri, 0);
    assert.ok(!completed.some((entry) => formatDiagnosticCode(entry.code) === "missing-argument"));
    const completedText = doc.lineAt(line).text;
    const afterValue = await vscode.commands.executeCommand<vscode.CompletionList>(
      "vscode.executeCompletionItemProvider",
      doc.uri,
      new vscode.Position(line, completedText.length),
    );
    const afterLabels = (afterValue?.items ?? []).map((item) =>
      typeof item.label === "string" ? item.label : item.label.label,
    );
    assert.ok(afterLabels.includes("hdr"), afterLabels.join(", "));
    const valueAt = completedText.lastIndexOf("application/json");
    const valueHover = await vscode.commands.executeCommand<vscode.Hover[]>(
      "vscode.executeHoverProvider",
      doc.uri,
      new vscode.Position(line, valueAt),
    );
    const valueText = valueHover
      .flatMap((entry) => entry.contents)
      .map((entry) => (typeof entry === "string" ? entry : entry.value))
      .join("\n");
    assert.match(valueText, /Header value|fmt|Log-format/);

    const methIncomplete =
      "defaults\n  option httpchk\nbackend b\n    http-check send meth GET hdr Host\n";
    doc = await openHaproxyDocument(methIncomplete);
    const methLine = methIncomplete.split("\n")[line];
    const methMissing = (await waitForDiagnosticCode(doc.uri, "missing-argument")).filter(
      (entry) => formatDiagnosticCode(entry.code) === "missing-argument",
    );
    assert.strictEqual(methMissing.length, 1);
    assert.strictEqual(methMissing[0].range.start.character, methLine.lastIndexOf("Host"));
    const methInside = await vscode.commands.executeCommand<vscode.SignatureHelp>(
      "vscode.executeSignatureHelpProvider",
      doc.uri,
      new vscode.Position(line, methLine.length),
    );
    assert.strictEqual(methInside?.activeParameter, 0);
    const methAfter = `${methIncomplete.trimEnd()} \n`;
    doc = await openHaproxyDocument(methAfter);
    const methAfterLine = methAfter.split("\n")[line];
    const methSignature = await vscode.commands.executeCommand<vscode.SignatureHelp>(
      "vscode.executeSignatureHelpProvider",
      doc.uri,
      new vscode.Position(line, methAfterLine.length),
    );
    assert.match(methSignature?.signatures[0]?.label ?? "", /hdr/);
    assert.strictEqual(methSignature?.activeParameter, 1);

    const expectPartial = "defaults\n  option httpchk\nbackend b\n    http-check expect st\n";
    doc = await openHaproxyDocument(expectPartial);
    const expectText = expectPartial.split("\n")[line];
    const expectItems = await vscode.commands.executeCommand<vscode.CompletionList>(
      "vscode.executeCompletionItemProvider",
      doc.uri,
      new vscode.Position(line, expectText.length),
    );
    const expectLabels = (expectItems?.items ?? []).map((item) =>
      typeof item.label === "string" ? item.label : item.label.label,
    );
    assert.ok(expectLabels.includes("status"), expectLabels.join(", "));

    doc = await openHaproxyDocument(
      "defaults\n  option httpchk\nbackend b\n    http-check expect status 200 \n",
    );
    const afterStatus = await vscode.commands.executeCommand<vscode.CompletionList>(
      "vscode.executeCompletionItemProvider",
      doc.uri,
      new vscode.Position(line, "    http-check expect status 200 ".length),
    );
    const afterStatusLabels = (afterStatus?.items ?? []).map((item) =>
      typeof item.label === "string" ? item.label : item.label.label,
    );
    assert.ok(afterStatusLabels.includes("on-success"), afterStatusLabels.join(", "));
    assert.ok(!afterStatusLabels.includes("!"), afterStatusLabels.join(", "));
    assert.ok(!afterStatusLabels.includes("string"), afterStatusLabels.join(", "));
  });
});
