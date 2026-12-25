// Use the same latency metric and report formats for checking and calibration.
function toBenchResult(name, stats) {
  const count = stats.samplesCount ?? stats.sampleCount ?? stats.samples?.length;
  const { p995, moe = 0 } = stats;
  if (
    typeof name !== "string" ||
    !name.trim() ||
    !Number.isInteger(count) ||
    count <= 0 ||
    !Number.isFinite(p995) ||
    p995 < 0 ||
    !Number.isFinite(moe) ||
    moe < 0
  ) {
    throw new Error(`Invalid p995 latency or sample count for ${name}`);
  }
  return { name, p995, moe, median: stats.median ?? stats.p50 ?? 0, p75: stats.p75 ?? 0 };
}

export function collectBenchmarks(report) {
  if (report.success === false || report.numFailedTests > 0 || report.numFailedTestSuites > 0) {
    throw new Error("Cannot use a failed benchmark run");
  }
  const results = [];
  for (const file of report.testResults ?? []) {
    for (const assertion of file.assertionResults ?? []) {
      for (const group of assertion.benchmarks ?? []) {
        for (const task of group.tasks ?? []) {
          results.push(toBenchResult(task.name, task.latency ?? {}));
        }
      }
    }
  }
  if (report.testResults?.length) {
    if (report.numTotalTests !== undefined && results.length !== report.numTotalTests) {
      throw new Error("Missing benchmark measurements in Vitest report");
    }
    return results;
  }
  for (const file of report.files ?? []) {
    for (const group of file.groups ?? []) {
      for (const bench of group.benchmarks ?? []) {
        results.push(toBenchResult(bench.name, bench));
      }
    }
  }
  return results;
}

export function parseLineCount(name) {
  const match = name.match(/\((\d+) lines\)/);
  return match ? Number.parseInt(match[1], 10) : null;
}

export function matchesRule(name, rule) {
  if (rule.name) {
    return name === rule.name;
  }
  if (rule.namePattern) {
    return new RegExp(rule.namePattern).test(name);
  }
  return false;
}

// Keep small file timings and full recomputes for comparison.
export function shouldGuardBenchmark(name) {
  const lines = parseLineCount(name);
  return !name.startsWith("diagnostics edit baseline:") && (lines === null || lines >= 500);
}
