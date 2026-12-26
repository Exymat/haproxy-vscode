#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";

const version = process.argv[2];
const sha = process.argv[3];
const currentRunId = process.env.GITHUB_RUN_ID;
const repository = process.env.GITHUB_REPOSITORY;

if (!version || !sha || !repository) {
  console.error("Usage: node scripts/reuse-candidate-vsix.mjs <version> <sha>");
  process.exit(1);
}

function gh(args) {
  const result = spawnSync("gh", args, { encoding: "utf8" });
  if (result.status !== 0) {
    throw new Error((result.stderr || result.stdout || "gh command failed").trim());
  }
  return result.stdout;
}

function createdTag(runId) {
  const view = JSON.parse(gh(["run", "view", String(runId), "--json", "jobs"]));
  const releaseJob = (view.jobs ?? []).find((job) => job.name === "Tag and publish");
  const tagStep = (releaseJob?.steps ?? []).find(
    (step) => step.name === "Create tag when package version changes",
  );
  return tagStep?.conclusion === "success";
}

const runs = JSON.parse(
  gh([
    "run",
    "list",
    "--workflow",
    "tag-release.yml",
    "--commit",
    sha,
    "--json",
    "databaseId,createdAt",
    "--limit",
    "50",
  ]),
).sort((left, right) => Date.parse(left.createdAt) - Date.parse(right.createdAt));

function retainedCandidate(runId) {
  const artifacts = JSON.parse(gh(["api", `repos/${repository}/actions/runs/${runId}/artifacts`]));
  return (artifacts.artifacts ?? []).find(
    (artifact) => artifact.name === "candidate-vsix" && artifact.expired === false,
  );
}

const currentRetained = currentRunId ? retainedCandidate(currentRunId) : undefined;
const tagRun = currentRetained
  ? { databaseId: currentRunId }
  : runs.find(
      (run) => String(run.databaseId) !== String(currentRunId) && createdTag(run.databaseId),
    );

if (!tagRun) {
  console.error(
    `No tag-creating release run found for ${version} at ${sha}. A partial-publish retry must reuse the VSIX from the run that created the tag.`,
  );
  process.exit(1);
}

const retained = currentRetained ?? retainedCandidate(tagRun.databaseId);
if (!retained) {
  console.error(
    `The tag-creating run ${tagRun.databaseId} has no retained candidate-vsix artifact for ${version}.`,
  );
  process.exit(1);
}

const downloaded = spawnSync(
  "gh",
  ["run", "download", String(tagRun.databaseId), "-n", "candidate-vsix", "-D", "."],
  { stdio: "inherit" },
);
if (downloaded.status !== 0) {
  process.exit(downloaded.status ?? 1);
}

const vsix = `haproxy-config-${version}.vsix`;
const recorded = readFileSync("release-artifact.txt", "utf8");
const expectedDigest = /^sha256=([0-9a-f]{64})$/m.exec(recorded)?.[1];
const actualDigest = createHash("sha256").update(readFileSync(vsix)).digest("hex");
if (!expectedDigest || expectedDigest !== actualDigest || !recorded.includes(`source=${sha}`)) {
  console.error(
    `Retained candidate-vsix from run ${tagRun.databaseId} does not match its recorded digest for ${sha}.`,
  );
  process.exit(1);
}

console.log(
  `Reused candidate-vsix from tag-creating run ${tagRun.databaseId} for ${version} at ${sha}`,
);
