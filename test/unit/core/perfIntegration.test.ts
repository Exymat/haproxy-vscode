import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { benchFixturePath, type PerfReport } from "../../bench/helpers";

describe("benchFixturePath", () => {
  it("resolves bench fixtures from the source tree", () => {
    const path = benchFixturePath("large-valid.cfg");
    expect(existsSync(path)).toBe(true);
    expect(path.replace(/\\/g, "/")).toContain("/test/bench/fixtures/large-valid.cfg");
  });
});

describe("check-perf-integration-thresholds.mjs", () => {
  const sampleReport = join(__dirname, "../../bench/fixtures/perf-integration-report.sample.json");

  it("passes for a report within configured limits", () => {
    const result = spawnSync(
      "node",
      ["scripts/check-perf-integration-thresholds.mjs", sampleReport],
      { cwd: join(__dirname, "../../.."), encoding: "utf-8" },
    );
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("All configured integration perf thresholds passed.");
  });

  it("rejects a provider measurement without a budget", () => {
    const directory = mkdtempSync(join(tmpdir(), "haproxy-perf-"));
    try {
      const report = JSON.parse(readFileSync(sampleReport, "utf8")) as PerfReport;
      report.benchmarks.push({ ...report.benchmarks[0], name: "new_provider" });
      const path = join(directory, "report.json");
      writeFileSync(path, JSON.stringify(report));
      const result = spawnSync(
        process.execPath,
        ["scripts/check-perf-integration-thresholds.mjs", path],
        {
          cwd: join(__dirname, "../../.."),
          encoding: "utf8",
        },
      );
      expect(result.status).toBe(1);
      expect(result.stderr).toContain("Missing integration threshold for new_provider");
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });
});
