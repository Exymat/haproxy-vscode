#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { existsSync, globSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  FIXTURES_ENV,
  FOLDER_SCOPED_WORKSPACE_ENV,
  USER_DATA_DIR_ENV,
  WORKSPACE_ENV,
  cleanupStagedFixtures,
  stageIntegrationFixtures,
} from "./lib/integration-fixtures.mjs";
import { resolveVscodeTestVersion } from "./lib/vscode-test-version.mjs";

const SHARD_GREP = {
  smoke:
    "Activation smoke|Provider command smoke|Version bundle smoke|Workspace rename E2E|Workspace rename cold start",
  workspace: "Workspace symbols E2E",
  settings: "Diagnostics lifecycle|Folder-scoped HAProxy version",
};

function parseArgs(argv) {
  const passthrough = [];
  let shard = process.env.HAPROXY_INTEGRATION_SHARD;

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if ((arg === "--shard" || arg === "--suite") && argv[index + 1]) {
      shard = argv[index + 1];
      index += 1;
      continue;
    }
    passthrough.push(arg);
  }

  if (!shard) {
    return { shard, args: passthrough };
  }
  const grep = SHARD_GREP[shard];
  if (!grep) {
    console.error(
      `Unknown integration shard '${shard}'. Expected: ${Object.keys(SHARD_GREP).join(", ")}`,
    );
    process.exit(1);
  }
  return { shard, args: ["--grep", grep, ...passthrough] };
}

function gitPorcelain() {
  const result = spawnSync("git", ["status", "--porcelain"], {
    encoding: "utf8",
    shell: process.platform === "win32",
  });
  if (result.status !== 0) {
    if ((result.stderr ?? "").includes("dubious ownership")) {
      console.warn(
        "Skipping integration clean-worktree guard because Git rejected sandbox ownership.",
      );
      return null;
    }
    console.error(result.stderr || "git status failed");
    process.exit(result.status ?? 1);
  }
  return result.stdout;
}

function assertNoNewChanges(before, after) {
  if (before === null || after === null) {
    return;
  }
  if (before === after) {
    console.log("No new tracked file changes from integration tests.");
    return;
  }

  console.error("Integration tests changed tracked files.");
  const beforeLines = new Set(before.split(/\r?\n/).filter(Boolean));
  const newOrChanged = after
    .split(/\r?\n/)
    .filter(Boolean)
    .filter((line) => !beforeLines.has(line));
  if (newOrChanged.length > 0) {
    console.error(newOrChanged.join("\n"));
  } else {
    console.error(after.trim());
  }
  process.exit(1);
}

const require = createRequire(import.meta.url);
const repoRoot = resolve(fileURLToPath(new URL("..", import.meta.url)));
const vscodeTestCli = join(dirname(require.resolve("@vscode/test-cli")), "bin.mjs");
const vscodeTestRunner = join(repoRoot, "scripts/legacy-mocha-runner.cjs");
const coldStartTest = join(
  repoRoot,
  "out/test/integration/suite/workspace-rename-cold-start.test.js",
);

function installedExtensionPath(extensionsDir) {
  const match = readdirSync(extensionsDir).find((name) =>
    name.toLowerCase().startsWith("exymat.haproxy-config-"),
  );
  if (!match) {
    throw new Error(`Installed HAProxy extension was not found in ${extensionsDir}`);
  }
  const extensionPath = join(extensionsDir, match);
  if (!existsSync(join(extensionPath, "package.json"))) {
    throw new Error(`Installed extension is missing package.json at ${extensionPath}`);
  }
  return extensionPath;
}

function launchInstalledTests({
  vscodeExecutablePath,
  files,
  grep,
  workspace,
  fixturesDir,
  userDataDir,
  extensionsDir,
  extensionDevelopmentPath,
}) {
  const env = {
    ...process.env,
    [FIXTURES_ENV]: fixturesDir,
    [WORKSPACE_ENV]: workspace,
    VSCODE_TEST_OPTIONS: JSON.stringify({
      mochaOpts: {
        timeout: 30000,
        ui: "tdd",
        ...(grep ? { grep } : {}),
      },
      files,
      preload: [join(repoRoot, "out/test/integration/suite/preload.js")],
      colorDefault: true,
    }),
  };
  delete env.ELECTRON_RUN_AS_NODE;
  const result = spawnSync(
    vscodeExecutablePath,
    [
      workspace,
      "--no-sandbox",
      "--disable-gpu-sandbox",
      "--disable-updates",
      "--skip-welcome",
      "--skip-release-notes",
      "--no-cached-data",
      "--disable-workspace-trust",
      `--extensionTestsPath=${vscodeTestRunner}`,
      `--extensionDevelopmentPath=${extensionDevelopmentPath}`,
      `--user-data-dir=${userDataDir}`,
      `--extensions-dir=${extensionsDir}`,
      "--disable-extensions",
    ],
    {
      stdio: "inherit",
      env,
    },
  );
  if (result.status !== 0) {
    process.exit(result.status ?? 1);
  }
}

async function launchDevelopmentTests({
  vscodeVersion,
  workspace,
  fixturesDir,
  userDataDir,
  grep,
  shard,
}) {
  const { downloadAndUnzipVSCode } = await import("@vscode/test-electron");
  const vscodeExecutablePath = await downloadAndUnzipVSCode(vscodeVersion);
  const extensionsDir = join(userDataDir, "extensions");
  const runColdStart = !shard || shard === "smoke";
  if (runColdStart) {
    launchInstalledTests({
      vscodeExecutablePath,
      files: [coldStartTest],
      grep: grep ?? "Workspace rename cold start",
      workspace,
      fixturesDir,
      userDataDir,
      extensionsDir,
      extensionDevelopmentPath: repoRoot,
    });
  }

  const files = globSync("out/test/integration/**/*.test.js", { cwd: repoRoot })
    .map((file) => join(repoRoot, file))
    .filter((file) => file !== coldStartTest);
  launchInstalledTests({
    vscodeExecutablePath,
    files,
    grep,
    workspace,
    fixturesDir,
    userDataDir,
    extensionsDir,
    extensionDevelopmentPath: repoRoot,
  });
}

async function installAndLaunchVsix(vsixPath, userDataDir, workspace, fixturesDir, grep, shard) {
  const { downloadAndUnzipVSCode, resolveCliArgsFromVSCodeExecutablePath } =
    await import("@vscode/test-electron");
  const vscodeVersion = resolveVscodeTestVersion(repoRoot);
  const vscodeExecutablePath = await downloadAndUnzipVSCode(vscodeVersion);
  const extensionsDir = join(userDataDir, "extensions");
  const [cli, ...resolvedArgs] = resolveCliArgsFromVSCodeExecutablePath(vscodeExecutablePath);
  const cliArgs = resolvedArgs.filter(
    (arg) => !arg.startsWith("--user-data-dir=") && !arg.startsWith("--extensions-dir="),
  );
  const installed = spawnSync(
    cli,
    [
      ...cliArgs,
      "--install-extension",
      vsixPath,
      `--user-data-dir=${userDataDir}`,
      `--extensions-dir=${extensionsDir}`,
    ],
    { stdio: "inherit", shell: process.platform === "win32" },
  );
  if (installed.error) {
    console.error(installed.error);
  }
  if (installed.status !== 0) {
    process.exit(installed.status ?? 1);
  }

  const extensionDevelopmentPath = installedExtensionPath(extensionsDir);
  const runColdStart = !shard || shard === "smoke";
  if (runColdStart) {
    launchInstalledTests({
      vscodeExecutablePath,
      files: [coldStartTest],
      grep: grep ?? "Workspace rename cold start",
      workspace,
      fixturesDir,
      userDataDir,
      extensionsDir,
      extensionDevelopmentPath,
    });
  }

  const files = globSync("out/test/integration/**/*.test.js", { cwd: repoRoot })
    .map((file) => join(repoRoot, file))
    .filter((file) => file !== coldStartTest);
  launchInstalledTests({
    vscodeExecutablePath,
    files,
    grep,
    workspace,
    fixturesDir,
    userDataDir,
    extensionsDir,
    extensionDevelopmentPath,
  });
}

const statusBefore = gitPorcelain();
const { tempDir, fixturesDir, workspace, userDataDir } = stageIntegrationFixtures();
const { shard, args: parsedArgs } = parseArgs(process.argv.slice(2));
const grep = parsedArgs[0] === "--grep" ? parsedArgs[1] : undefined;

try {
  if (process.env.HAPROXY_SMOKE_VSIX) {
    await installAndLaunchVsix(
      process.env.HAPROXY_SMOKE_VSIX,
      userDataDir,
      workspace,
      fixturesDir,
      grep,
      shard,
    );
  } else {
    const vscodeVersion = resolveVscodeTestVersion(repoRoot);
    if (vscodeVersion) {
      await launchDevelopmentTests({
        vscodeVersion,
        workspace,
        fixturesDir,
        userDataDir,
        grep,
        shard,
      });
    } else {
      const vscodeTestArgs = [vscodeTestCli, ...parsedArgs];
      if (shard && shard !== "smoke") {
        vscodeTestArgs.push("--label", "integration");
      }
      const tests = spawnSync(process.execPath, vscodeTestArgs, {
        stdio: "inherit",
        shell: false,
        env: {
          ...process.env,
          [FIXTURES_ENV]: fixturesDir,
          [WORKSPACE_ENV]: workspace,
          [FOLDER_SCOPED_WORKSPACE_ENV]: workspace,
          [USER_DATA_DIR_ENV]: userDataDir,
        },
      });
      if (tests.status !== 0) {
        process.exit(tests.status ?? 1);
      }
    }
  }

  assertNoNewChanges(statusBefore, gitPorcelain());
} finally {
  cleanupStagedFixtures(tempDir);
}
