#!/usr/bin/env node
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { extractZip, listZipEntries } from "./lib/vsix-zip.mjs";

const vsixPath = process.argv[2];
if (!vsixPath || !existsSync(vsixPath)) {
  console.error("Usage: node scripts/verify-vsix-inventory.mjs <extension.vsix>");
  process.exit(1);
}

const archive = readFileSync(vsixPath);
const listing = listZipEntries(archive)
  .map((entry) => entry.name.replace(/^extension\//, "").replaceAll("\\", "/"))
  .filter(Boolean);

function fail(message) {
  console.error(`VSIX inventory verification failed: ${message}`);
  process.exit(1);
}

function hasEntry(path) {
  return listing.includes(path) || listing.includes(`extension/${path}`);
}

if (!hasEntry("package.json") || !hasEntry("out/extension.js")) {
  fail("archive must contain package.json and out/extension.js");
}

const versions = ["2.6", "2.8", "3.0", "3.2", "3.4"];
for (const version of versions) {
  for (const artifact of [version, `${version}r1`]) {
    for (const path of [
      `schemas/haproxy-${artifact}.schema.json`,
      `schemas/haproxy-${artifact}.language.json`,
      `syntaxes/haproxy-${artifact}.tmLanguage.json`,
    ]) {
      if (!hasEntry(path)) {
        fail(`missing profile artifact ${path}`);
      }
    }
  }
}

const forbidden = [
  "out/tooling/artifact.js",
  "out/tooling/diagnostics.js",
  "docs/1.0-readiness-audit.md",
  "src/extension.ts",
  "test/unit/diagnostics/ruleFlowCodeAction.test.ts",
];
for (const path of forbidden) {
  if (hasEntry(path)) {
    fail(`internal file shipped in VSIX: ${path}`);
  }
}

const extractDir = mkdtempSync(join(tmpdir(), "haproxy-vsix-"));
try {
  extractZip(archive, extractDir);
  const manifestPath = existsSync(join(extractDir, "extension", "package.json"))
    ? join(extractDir, "extension", "package.json")
    : join(extractDir, "package.json");
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  if (manifest.main !== "./out/extension.js") {
    fail(`unexpected entrypoint ${manifest.main}`);
  }
} finally {
  rmSync(extractDir, { recursive: true, force: true });
}

console.log(`VSIX inventory verification passed (${listing.length} entries)`);
