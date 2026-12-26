import * as assert from "node:assert";
import * as vscode from "vscode";

import {
  ensureHaproxyVersion,
  openFixture,
  positionOf,
  renameEditsAt,
  resetHaproxySettings,
  updateHaproxySetting,
  waitForReferenceUris,
} from "./helpers";

suite("Workspace rename cold start", () => {
  suiteSetup(async function () {
    this.timeout(60000);
    await resetHaproxySettings();
    await ensureHaproxyVersion("3.2");
    await updateHaproxySetting("workspaceSymbols.enabled", true);
    await updateHaproxySetting("workspaceSymbols.include", ["**/workspace-symbols/**/*.cfg"]);
    await updateHaproxySetting("workspaceSymbols.exclude", []);
    await updateHaproxySetting("workspaceSymbols.maxFiles", 20);
    await updateHaproxySetting("workspaceSymbols.debounceMs", 100);
  });

  suiteTeardown(async () => {
    await resetHaproxySettings();
  });

  test("cold-start rename either waits or edits every indexed file", async () => {
    const frontend = await openFixture("workspace-symbols/frontends/web.cfg");
    const backend = await openFixture("workspace-symbols/backends/api.cfg");
    let edit: vscode.WorkspaceEdit | undefined;
    try {
      edit = await renameEditsAt(frontend.uri, positionOf(frontend, "api"), "api-cold");
    } catch (error) {
      assert.match(String(error), /updating|failed to build|retry|skipped eligible files/i);
    }
    if (!edit) {
      await waitForReferenceUris(backend.uri, positionOf(backend, "api"), [
        "/workspace-symbols/backends/api.cfg",
        "/workspace-symbols/frontends/web.cfg",
      ]);
      edit = await renameEditsAt(frontend.uri, positionOf(frontend, "api"), "api-cold");
    }
    assert.ok(edit, "Expected rename workspace edit after the index is ready");
    assert.ok(edit.get(frontend.uri)?.[0], "Expected frontend rename edit");
    assert.ok(edit.get(backend.uri)?.[0], "Expected backend rename edit");
  });
});
