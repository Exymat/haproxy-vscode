#!/usr/bin/env node
/**
 * Validate integration perf JSON output against test/bench/perf-integration-thresholds.json.
 * Exits non-zero when any benchmark exceeds its configured p95 limit.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(__dirname, "..");

const reportPath = process.argv[2] ?? join(repoRoot, "scripts/reports/perf-integration.json");
const thresholdsPath = join(repoRoot, "test/bench/perf-integration-thresholds.json");

function loadJson(path) {
  return JSON.parse(readFileSync(path, "utf-8"));
}

function main() {
  const report = loadJson(reportPath);
  const config = loadJson(thresholdsPath);
  const failures = [];

  console.log(`Integration perf threshold check: ${reportPath}`);
  console.log("");

  const unexpected = [];
  for (const entry of report.benchmarks ?? []) {
    if (!config.thresholds.some((rule) => rule.name === entry.name)) {
      unexpected.push(entry.name);
    }
  }

  const missing = [];
  for (const rule of config.thresholds) {
    const entry = report.benchmarks?.find((candidate) => candidate.name === rule.name);
    const actual = entry?.stats?.p95;
    if (!Number.isFinite(actual) || actual < 0 || !(entry.stats.count > 0)) {
      missing.push(rule.name);
      continue;
    }

    const status = actual <= rule.maxMs ? "ok" : "FAIL";
    const baselineHint = rule.baselineMs !== undefined ? `, baseline ${rule.baselineMs}ms` : "";
    console.log(
      `[${status}] ${entry.name}: p95=${actual.toFixed(3)}ms (limit ${rule.maxMs}ms${baselineHint})`,
    );
    if (actual > rule.maxMs) {
      failures.push({
        name: entry.name,
        actual,
        limit: rule.maxMs,
      });
    }
  }

  console.log("");
  if (!unexpected.length && failures.length === 0 && missing.length === 0) {
    console.log("All configured integration perf thresholds passed.");
    return;
  }

  for (const name of unexpected) {
    console.error(`Missing integration threshold for ${name}`);
  }
  for (const name of missing) {
    console.error(`No integration benchmark measurement for threshold ${name}`);
  }
  if (failures.length > 0) {
    console.error(`${failures.length} threshold(s) exceeded:`);
  }
  for (const failure of failures) {
    console.error(`  - ${failure.name}: ${failure.actual.toFixed(3)}ms > ${failure.limit}ms`);
  }
  process.exit(1);
}

main();
