#!/usr/bin/env node
import { spawnSync } from "node:child_process";

const VERSION_PATTERN = /^\d+\.\d+\.\d+$/;
const push = process.argv.includes("--push");
const dryRun = process.argv.includes("--dry-run");
const requireHead = process.argv.includes("--require-head");

/**
 * @param {string[]} args
 * @param {{ allowFailure?: boolean }} [options]
 * @returns {string}
 */
function git(args, options = {}) {
  const result = spawnSync("git", ["--no-pager", ...args], {
    encoding: "utf8",
    env: { ...process.env, GIT_PAGER: "cat", PAGER: "cat" },
  });

  if (result.status !== 0) {
    if (options.allowFailure) {
      return "";
    }
    const detail = (result.stderr || result.stdout || "git command failed").trim();
    throw new Error(`git ${args.join(" ")}: ${detail}`);
  }

  return result.stdout.trim();
}

/**
 * @param {string} commit
 * @returns {string | null}
 */
function versionAt(commit) {
  const raw = git(["show", `${commit}:package.json`], { allowFailure: true });
  if (!raw) {
    return null;
  }

  try {
    const version = JSON.parse(raw).version;
    return typeof version === "string" ? version : null;
  } catch {
    return null;
  }
}

/**
 * Commit that first set package.json to `version` on the current first-parent history.
 * @param {string} version
 * @returns {string}
 */
function findVersionCommit(version) {
  let commit = git(["rev-parse", "HEAD"]);

  while (true) {
    const parent = git(["rev-parse", "--verify", `${commit}^`], {
      allowFailure: true,
    });
    if (!parent || versionAt(parent) !== version) {
      return commit;
    }
    commit = parent;
  }
}

function main() {
  const version = versionAt("HEAD");
  if (!version || !VERSION_PATTERN.test(version)) {
    throw new Error(`package.json version must look like 0.24.0, got ${JSON.stringify(version)}`);
  }

  const versionCommit = findVersionCommit(version);
  const existing = git(["rev-parse", "--verify", `refs/tags/${version}`], {
    allowFailure: true,
  });

  const head = git(["rev-parse", "HEAD"]);
  if (requireHead && head !== versionCommit) {
    throw new Error(
      `HEAD ${head} differs from version commit ${versionCommit}; refuse to package or tag different source`,
    );
  }

  if (existing) {
    const taggedCommit = git(["rev-parse", `${version}^{commit}`]);
    if (taggedCommit !== versionCommit) {
      throw new Error(
        `Tag ${version} already points at ${taggedCommit}, expected ${versionCommit}`,
      );
    }
    if (requireHead && head !== taggedCommit) {
      throw new Error(
        `HEAD ${head} differs from tagged ${version} at ${taggedCommit}; refuse to package different source`,
      );
    }
    console.log(`Tag ${version} already exists on ${versionCommit}`);
    return;
  }

  if (dryRun) {
    console.log(`Would create tag ${version} on ${versionCommit}`);
    return;
  }

  git(["tag", version, versionCommit]);
  console.log(`Created tag ${version} on ${versionCommit}`);

  if (push) {
    git(["push", "origin", `refs/tags/${version}`]);
    console.log(`Pushed tag ${version}`);
  }
}

try {
  main();
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
}
