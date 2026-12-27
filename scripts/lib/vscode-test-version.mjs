import { readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * Resolve the VS Code build used by host tests.
 * Unset HAPROXY_VSCODE_VERSION keeps the latest stable editor.
 * `minimum` reads the floor from engines.vscode.
 *
 * @param {string} repoRoot
 * @param {NodeJS.ProcessEnv} [env]
 * @returns {string | undefined}
 */
export function resolveVscodeTestVersion(repoRoot, env = process.env) {
  const requested = env.HAPROXY_VSCODE_VERSION;
  if (!requested) {
    return undefined;
  }
  if (requested !== "minimum") {
    return requested;
  }

  const engines = JSON.parse(readFileSync(join(repoRoot, "package.json"), "utf8")).engines?.vscode;
  const match = typeof engines === "string" ? /(\d+\.\d+\.\d+)/.exec(engines) : null;
  if (!match) {
    throw new Error(`Cannot parse minimum VS Code version from engines.vscode: ${engines}`);
  }
  return match[1];
}
