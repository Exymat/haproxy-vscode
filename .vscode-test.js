const { defineConfig } = require("@vscode/test-cli");

function vscodeTestVersion() {
  const requested = process.env.HAPROXY_VSCODE_VERSION;
  if (!requested) {
    return undefined;
  }
  if (requested !== "minimum") {
    return requested;
  }
  const engines = require("./package.json").engines.vscode;
  const match = /(\d+\.\d+\.\d+)/.exec(engines);
  if (!match) {
    throw new Error(`Cannot parse minimum VS Code version from engines.vscode: ${engines}`);
  }
  return match[1];
}

const vscodeVersion = vscodeTestVersion();

const FIXTURES_ENV = "HAPROXY_INTEGRATION_FIXTURES_DIR";
const WORKSPACE_ENV = "HAPROXY_INTEGRATION_WORKSPACE";
const FOLDER_SCOPED_WORKSPACE_ENV = "HAPROXY_INTEGRATION_FOLDER_SCOPED_WORKSPACE";
const USER_DATA_DIR_ENV = "HAPROXY_INTEGRATION_USER_DATA_DIR";

const mochaBase = {
  timeout: 30000,
  require: ["./out/test/integration/suite/preload.js"],
};

const folderScopedWorkspace = process.env[FOLDER_SCOPED_WORKSPACE_ENV];
const integrationWorkspace =
  process.env[WORKSPACE_ENV] || folderScopedWorkspace || process.env[FIXTURES_ENV];
const launchArgs = [
  "--disable-extensions",
  ...(process.env[USER_DATA_DIR_ENV] ? [`--user-data-dir=${process.env[USER_DATA_DIR_ENV]}`] : []),
];
const extensionDevelopmentPath = process.env.HAPROXY_EXTENSION_DEVELOPMENT_PATH;
const cliGrep = process.argv.includes("--grep") || process.argv.includes("-g");
const integrationFiles = [
  "out/test/integration/suite/activation-smoke.test.js",
  "out/test/integration/suite/diagnostics-lifecycle.test.js",
  "out/test/integration/suite/folder-scoped-version.test.js",
  "out/test/integration/suite/perf.test.js",
  "out/test/integration/suite/provider-command-smoke.test.js",
  "out/test/integration/suite/symbol-settings.test.js",
  "out/test/integration/suite/version-bundle-smoke.test.js",
  "out/test/integration/suite/workspace-rename-e2e.test.js",
  "out/test/integration/suite/workspace-symbols-e2e.test.js",
];

/** @type {import('@vscode/test-cli').TestConfiguration} */
const config = {
  label: "integration",
  ...(vscodeVersion ? { version: vscodeVersion } : {}),
  files: integrationFiles,
  workspaceFolder: integrationWorkspace || "./test/integration/fixtures",
  ...(extensionDevelopmentPath ? { extensionDevelopmentPath } : {}),
  launchArgs,
  mocha: {
    ...mochaBase,
    ...(!integrationWorkspace && !cliGrep
      ? { grep: "Folder-scoped HAProxy version", invert: true }
      : {}),
  },
};

const coldStartConfig = {
  label: "cold-start-rename",
  ...(vscodeVersion ? { version: vscodeVersion } : {}),
  files: "out/test/integration/suite/workspace-rename-cold-start.test.js",
  workspaceFolder: integrationWorkspace || "./test/integration/fixtures",
  ...(extensionDevelopmentPath ? { extensionDevelopmentPath } : {}),
  launchArgs,
  mocha: mochaBase,
};

module.exports = defineConfig([coldStartConfig, config]);
