import * as assert from "node:assert";
import * as path from "node:path";
import * as vscode from "vscode";

import {
  BENCH_LARGE_MAX_LINES,
  benchFixturePath,
  measureAsync,
  type PerfReportEntry,
  writePerfReport,
} from "../../bench/helpers";
import {
  assertHaproxyLanguage,
  fixturePath,
  waitForHaproxyGrammarLanguage,
  waitForSchemaDiagnostics,
  updateHaproxySetting,
} from "./helpers";

const runPerf = process.env.HAPROXY_PERF_BENCH === "1";
const EXTENSION_ID = "Exymat.haproxy-config";
const reportPath = path.resolve(__dirname, "../../../../scripts/reports/perf-integration.json");

const testFn = runPerf ? test : test.skip;

async function delay(ms: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForWorkspaceSymbol(query: string, timeoutMs = 10000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const symbols = await vscode.commands.executeCommand<unknown[]>(
      "vscode.executeWorkspaceSymbolProvider",
      query,
    );
    if (symbols && symbols.length > 0) {
      return;
    }
    await delay(50);
  }
  assert.fail(`Workspace symbols for "${query}" did not become ready`);
}

async function waitForHoverIdle(uri: vscode.Uri, doc: vscode.TextDocument): Promise<void> {
  await waitForHaproxyGrammarLanguage(doc);
  await waitForSchemaDiagnostics(uri, 0, 20000);
  const workspaceDebounceMs = vscode.workspace
    .getConfiguration("haproxy")
    .get<number>("workspaceSymbols.debounceMs", 750);
  await delay(workspaceDebounceMs + 250);
  await waitForWorkspaceSymbol("api");
  // Index publication re-runs diagnostics on open documents.
  await waitForSchemaDiagnostics(uri, 0, 20000);
}

async function waitForStableHover(
  uri: vscode.Uri,
  position: vscode.Position,
  timeoutMs = 10000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  let streak = 0;
  while (Date.now() < deadline) {
    const start = performance.now();
    const hovers = await vscode.commands.executeCommand<vscode.Hover[]>(
      "vscode.executeHoverProvider",
      uri,
      position,
    );
    const elapsed = performance.now() - start;
    if (hovers && hovers.length > 0 && elapsed < 50) {
      streak += 1;
      if (streak >= 5) {
        return;
      }
    } else {
      streak = 0;
    }
  }
  assert.fail("Hover provider did not stabilize");
}

suite("Perf", function () {
  this.timeout(120000);

  const results: PerfReportEntry[] = [];

  suiteTeardown(() => {
    if (!runPerf || results.length === 0) {
      return;
    }
    writePerfReport(reportPath, results);
  });

  testFn("activation to first completion", async () => {
    const stats = await measureAsync(
      async () => {
        const ext = vscode.extensions.getExtension(EXTENSION_ID);
        assert.ok(ext, `Extension ${EXTENSION_ID} not found`);
        await ext.activate();
        assert.strictEqual(ext.isActive, true, "Extension did not activate");

        const uri = vscode.Uri.file(fixturePath("sample.cfg"));
        const doc = await vscode.workspace.openTextDocument(uri);
        await vscode.window.showTextDocument(doc);

        const deadline = Date.now() + 10000;
        let ready = false;
        while (Date.now() < deadline) {
          const items = await vscode.commands.executeCommand<vscode.CompletionList>(
            "vscode.executeCompletionItemProvider",
            doc.uri,
            new vscode.Position(0, 0),
          );
          if (items && items.items.length > 0) {
            ready = true;
            break;
          }
          await new Promise((resolve) => setTimeout(resolve, 100));
        }
        assert.ok(ready, "Completion provider did not become ready");
      },
      { warmup: 0, iterations: 1 },
    );

    results.push({
      name: "activation_to_first_completion",
      unit: "ms",
      stats,
    });
  });

  testFn("hover E2E on balance directive", async () => {
    const ext = vscode.extensions.getExtension(EXTENSION_ID);
    assert.ok(ext);
    await ext.activate();

    const uri = vscode.Uri.file(fixturePath("sample.cfg"));
    const doc = await vscode.workspace.openTextDocument(uri);
    await vscode.window.showTextDocument(doc);
    // Perf keeps the fixture 750ms workspace debounce, so wait out indexing first.
    await waitForHoverIdle(uri, doc);

    const lines = doc.getText().split("\n");
    const balanceLine = lines.findIndex((line) => line.trim().startsWith("balance roundrobin"));
    assert.ok(balanceLine >= 0, "balance directive not found in fixture");
    const pos = new vscode.Position(balanceLine, 6);
    await waitForStableHover(uri, pos);

    const stats = await measureAsync(
      async () => {
        const hovers = await vscode.commands.executeCommand<vscode.Hover[]>(
          "vscode.executeHoverProvider",
          doc.uri,
          pos,
        );
        assert.ok(hovers && hovers.length > 0, "No hover result");
      },
      { warmup: 5, iterations: 20 },
    );

    results.push({
      name: "hover_e2e_balance",
      unit: "ms",
      stats,
    });
  });

  testFn("open large config until diagnostics stabilize", async () => {
    const ext = vscode.extensions.getExtension(EXTENSION_ID);
    assert.ok(ext);
    await ext.activate();

    // Keep full analysis enabled independently of user and default limits.
    await updateHaproxySetting("symbols.maxLines", BENCH_LARGE_MAX_LINES);
    await updateHaproxySetting("diagnostics.maxLines", BENCH_LARGE_MAX_LINES);
    const largePath = benchFixturePath("large-mixed.cfg");
    const uri = vscode.Uri.file(largePath);

    await vscode.commands.executeCommand("workbench.action.closeAllEditors");
    const stats = await measureAsync(
      async () => {
        let doc = await vscode.workspace.openTextDocument(uri);
        await vscode.window.showTextDocument(doc);
        doc = await waitForHaproxyGrammarLanguage(doc);
        assertHaproxyLanguage(doc);
        const diagnostics = await waitForSchemaDiagnostics(uri, 1, 20000);
        assert.ok(diagnostics.length > 0, "Expected diagnostics on the mixed stress fixture");
      },
      { warmup: 0, iterations: 1 },
    );

    results.push({
      name: "open_large_mixed_cfg_diagnostics",
      unit: "ms",
      stats,
      metadata: {
        fixture: "test/bench/fixtures/large-mixed.cfg",
        lineCount: (await vscode.workspace.openTextDocument(uri)).lineCount,
      },
    });
  });
});
