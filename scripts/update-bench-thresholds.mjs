#!/usr/bin/env node
/**
 * Regenerate test/bench/thresholds.json maxMs values from one or more vitest bench reports.
 *
 * Default aggregation dismisses sporadic CI spikes (Tukey IQR fence), then:
 *   baseline = max p995 among remaining (non-outlier) samples
 *   threshold = baseline + max(
 *     absoluteFloorMs,
 *     relativeMargin × baseline,
 *     statisticalMarginMs
 *   )
 *   maxMs = roundUpClean(threshold)
 *
 * Usage:
 *   node scripts/update-bench-thresholds.mjs [--downloads [dir]] [--conservative] [--prune] [report.json ...]
 *
 * --conservative  retain all measurements
 * --prune         allow removal of obsolete rules after a suite change
 */
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import {
  collectBenchmarks,
  matchesRule,
  parseLineCount,
  shouldGuardBenchmark,
} from "./lib/bench-report.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(__dirname, "..");
const thresholdsPath = join(repoRoot, "test/bench/thresholds.json");
const defaultReportPath = join(repoRoot, "scripts/reports/bench-latest.json");

const DEFAULT_FORMULA = {
  absoluteFloorMs: 1,
  relativeMargin: 0.25,
};

const DEFAULT_DERIVED = {
  tokenize: {
    minLines: 500,
    absoluteFloorMsPerLine: 0.01,
  },
};

const MIN_SAMPLES_FOR_ROBUST = 5;

function loadJson(path) {
  return JSON.parse(readFileSync(path, "utf-8"));
}

function parseArgs(argv) {
  const paths = [];
  let downloadsDir = null;
  let explicitDirectory = false;
  let conservative = false;
  let prune = false;

  for (let i = 2; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--prune") {
      prune = true;
      continue;
    }
    if (arg === "--conservative") {
      conservative = true;
      continue;
    }
    if (arg === "--downloads") {
      const next = argv[i + 1];
      if (next && !next.startsWith("-") && !next.endsWith(".json")) {
        downloadsDir = next;
        i += 1;
      } else {
        downloadsDir = join(homedir(), "Downloads");
      }
      continue;
    }
    if (statSync(arg, { throwIfNoEntry: false })?.isDirectory()) {
      explicitDirectory = true;
      paths.push(...discoverReportPaths(arg));
      continue;
    }
    paths.push(arg);
  }

  if (downloadsDir) {
    paths.push(...discoverReportPaths(downloadsDir));
  }

  if (paths.length === 0 && (downloadsDir || explicitDirectory)) {
    throw new Error("No benchmark reports found in the selected directory");
  }
  if (paths.length === 0) {
    paths.push(defaultReportPath);
  }

  return {
    reportPaths: [...new Set(paths)],
    conservative,
    prune,
  };
}

function discoverReportPaths(rootDir) {
  const paths = [];
  if (!existsSync(rootDir)) {
    return paths;
  }

  for (const entry of readdirSync(rootDir, { withFileTypes: true })) {
    const fullPath = join(rootDir, entry.name);
    if (entry.isDirectory()) {
      if (/^bench-report(\s*\(\d+\))?$/.test(entry.name)) {
        const reportPath = join(fullPath, "bench-latest.json");
        if (existsSync(reportPath)) {
          paths.push(reportPath);
        }
      }
      continue;
    }
    if (entry.isFile() && entry.name === "bench-latest.json") {
      paths.push(fullPath);
    }
  }

  return paths.sort((a, b) => {
    const num = (path) => Number.parseInt(path.match(/bench-report\s*\((\d+)\)/)?.[1] ?? "0", 10);
    return num(a) - num(b);
  });
}

function percentile(sorted, p) {
  if (sorted.length === 0) {
    return 0;
  }
  const idx = Math.ceil((p / 100) * sorted.length) - 1;
  return sorted[Math.max(0, Math.min(idx, sorted.length - 1))];
}

/**
 * Aggregate sample p995 values. Robust mode drops Tukey outliers then uses p90.
 * Returns outlier entries so verification can treat them as warnings.
 */
function aggregateSamples(samples, { conservative }) {
  if (samples.length === 0) {
    return null;
  }

  const rawMax = Math.max(...samples.map((sample) => sample.p995));

  if (conservative || samples.length < MIN_SAMPLES_FOR_ROBUST) {
    return {
      baselineMs: rawMax,
      statisticalMarginMs: Math.max(...samples.map((sample) => sample.moe)),
      rawMax,
      outliers: [],
      retained: samples,
      method: conservative ? "max" : "max (few samples)",
    };
  }

  const sortedP995 = [...samples.map((sample) => sample.p995)].sort((a, b) => a - b);
  const q1 = percentile(sortedP995, 25);
  const q3 = percentile(sortedP995, 75);
  const iqr = q3 - q1;
  const upperFence = q3 + 1.5 * iqr;

  const retained = iqr > 0 ? samples.filter((sample) => sample.p995 <= upperFence) : samples;
  const outliers = iqr > 0 ? samples.filter((sample) => sample.p995 > upperFence) : [];

  const pool = retained.length > 0 ? retained : samples;
  const poolP995 = [...pool.map((sample) => sample.p995)].sort((a, b) => a - b);
  // Max of non-outlier samples (p90 alone under-covers when variance is spread but not spiky).
  const baselineMs = poolP995[poolP995.length - 1];
  const p90 = percentile(poolP995, 90);

  return {
    baselineMs,
    statisticalMarginMs: Math.max(...pool.map((sample) => sample.moe)),
    rawMax,
    outliers,
    retained: pool,
    method:
      outliers.length > 0
        ? `robust max-of-retained=${baselineMs.toFixed(2)} ms (p90=${p90.toFixed(2)}, dismissed ${outliers.length} outlier(s), fence ${upperFence.toFixed(2)} ms)`
        : `robust max-of-retained=${baselineMs.toFixed(2)} ms (p90=${p90.toFixed(2)})`,
  };
}

function ruleKey(rule) {
  return rule.name ?? rule.namePattern ?? "";
}

function syncThresholdRules(config, reports, prune) {
  const names = reports.map(({ results, source, numPendingTests }) => {
    const set = new Set(results.map((bench) => bench.name));
    if (!set.size || set.size !== results.length || numPendingTests > 0) {
      throw new Error(`Expected a complete report with unique measurements: ${source}`);
    }
    return set;
  });
  const [first] = names;
  if (
    !first ||
    names.some((set) => set.size !== first.size || [...first].some((name) => !set.has(name)))
  ) {
    throw new Error("Supply complete reports from the same benchmark suite");
  }

  const removed = config.thresholds.filter(
    (rule) => ![...first].some((name) => matchesRule(name, rule)),
  );
  if (removed.length && !prune) {
    throw new Error(
      `Missing measurements: ${removed.map(ruleKey).join(", ")}. Use --prune only after intentionally removing benchmarks.`,
    );
  }
  // Give each workload its own budget so one slow case cannot mask a regression in another.
  config.thresholds = [...first]
    .filter(shouldGuardBenchmark)
    .sort()
    .map((name) => (name.startsWith("tokenize ") ? { name, derive: "tokenize" } : { name }));
}

function computeThresholdMs(baselineMs, statisticalMarginMs, formula) {
  const margin = Math.max(
    formula.absoluteFloorMs,
    formula.relativeMargin * baselineMs,
    statisticalMarginMs,
  );
  return baselineMs + margin;
}

function computeThresholdPerLine(baselineMsPerLine, statisticalMarginMsPerLine, formula, derived) {
  const margin = Math.max(
    derived.absoluteFloorMsPerLine,
    formula.relativeMargin * baselineMsPerLine,
    statisticalMarginMsPerLine,
  );
  return baselineMsPerLine + margin;
}

function roundUpClean(ms) {
  if (ms >= 100) {
    return Math.ceil(ms / 10) * 10;
  }
  if (ms >= 10) {
    return Math.ceil(ms / 5) * 5;
  }
  if (ms >= 2) {
    return Math.ceil(ms / 2) * 2;
  }
  return 2;
}

function roundUpCleanPerLine(msPerLine) {
  if (msPerLine >= 0.1) {
    return Math.ceil(msPerLine * 100) / 100;
  }
  if (msPerLine >= 0.01) {
    return Math.ceil(msPerLine * 200) / 200;
  }
  return Math.ceil(msPerLine * 1000) / 1000;
}

function computeRuleThreshold(samples, formula, options) {
  const aggregate = aggregateSamples(samples, options);
  const maxMs = roundUpClean(
    computeThresholdMs(aggregate.baselineMs, aggregate.statisticalMarginMs, formula),
  );
  return { ...aggregate, maxMs };
}

function computeTokenizePerLineThreshold(samples, formula, derivedDefaults, { conservative }) {
  const byName = new Map();
  for (const sample of samples) {
    if (!byName.has(sample.name)) {
      byName.set(sample.name, []);
    }
    byName.get(sample.name).push(sample);
  }

  let maxMsPerLine = 0;
  for (const group of byName.values()) {
    const aggregate = aggregateSamples(group, { conservative });
    const robust = roundUpCleanPerLine(
      computeThresholdPerLine(
        aggregate.baselineMs,
        aggregate.statisticalMarginMs,
        formula,
        derivedDefaults,
      ),
    );
    const coverRetained = Math.max(
      ...aggregate.retained.map((sample) =>
        roundUpCleanPerLine(
          computeThresholdPerLine(sample.p995, sample.moe, formula, derivedDefaults),
        ),
      ),
    );
    maxMsPerLine = Math.max(maxMsPerLine, robust, coverRetained);
  }
  return maxMsPerLine;
}

function outlierKey(sample) {
  return `${sample.report}::${sample.name}`;
}

function verifyReports(reports, config, outlierKeys = new Set()) {
  const failures = [];
  const outlierWarnings = [];

  for (const report of reports) {
    for (const bench of report.results) {
      const rule = (config.thresholds ?? []).find((entry) => matchesRule(bench.name, entry));
      if (rule && bench.p995 > rule.maxMs) {
        const failure = {
          report: report.source,
          name: bench.name,
          p995: bench.p995,
          limit: rule.maxMs,
        };
        if (outlierKeys.has(`${report.source}::${bench.name}`)) {
          outlierWarnings.push(failure);
        } else {
          failures.push(failure);
        }
      }

      const lineCount = parseLineCount(bench.name);
      const tokenizeDerived = config.derived?.tokenize;
      if (
        lineCount &&
        bench.name.startsWith("tokenize ") &&
        tokenizeDerived?.maxMsPerLine &&
        lineCount >= (tokenizeDerived.minLines ?? 500)
      ) {
        const msPerLine = bench.p995 / lineCount;
        if (msPerLine > tokenizeDerived.maxMsPerLine) {
          failures.push({
            report: report.source,
            name: bench.name,
            p995: msPerLine,
            limit: tokenizeDerived.maxMsPerLine,
            unit: "ms/line",
          });
        }
      }
    }
  }
  return { failures, outlierWarnings };
}

function main() {
  const { reportPaths, conservative, prune } = parseArgs(process.argv);
  const reports = reportPaths.map((path) => {
    const report = loadJson(path);
    const files = new Set(
      (report.testResults ?? report.files ?? []).map((file) => file.name?.split(/[\\/]/).pop()),
    );
    const missing = readdirSync(join(repoRoot, "test/bench")).filter(
      (file) => file.endsWith(".bench.ts") && !files.has(file),
    );
    if (missing.length) throw new Error(`Incomplete report ${path}: missing ${missing.join(", ")}`);
    return {
      source: path,
      results: collectBenchmarks(report),
      numPendingTests: report.numPendingTests,
    };
  });
  const config = loadJson(thresholdsPath);

  const formula = { ...DEFAULT_FORMULA, ...(config.formula ?? {}) };
  const derivedDefaults = {
    ...DEFAULT_DERIVED.tokenize,
    ...(config.derived?.tokenize ?? {}),
  };

  console.log(`Updating thresholds from ${reports.length} report(s):`);
  for (const path of reportPaths) {
    console.log(`  - ${path}`);
  }
  console.log(
    `Aggregation: ${conservative ? "conservative (global max p995)" : "robust (IQR outlier dismissal + max of retained)"}`,
  );
  console.log(
    `Formula: baseline + max(${formula.absoluteFloorMs} ms, ${formula.relativeMargin} × baseline, statisticalMarginMs)`,
  );
  console.log("Rounding: ×10 (≥100 ms), ×5 (≥10 ms), even (≥2 ms), min 2 ms");
  console.log("");

  syncThresholdRules(config, reports, prune);

  const outlierKeys = new Set();

  for (const rule of config.thresholds ?? []) {
    const samples = reports.map(({ results, source }) => ({
      ...results.find((bench) => bench.name === rule.name),
      report: source,
    }));
    const result = computeRuleThreshold(samples, formula, { conservative });
    for (const outlier of result.outliers) {
      outlierKeys.add(outlierKey(outlier));
    }

    const rawMaxMs = computeThresholdMs(result.baselineMs, result.statisticalMarginMs, formula);
    const maxMs = result.maxMs;

    rule.baselineMs = Math.ceil(result.baselineMs * 1000) / 1000;
    rule.statisticalMarginMs = Math.ceil(result.statisticalMarginMs * 10000) / 10000;
    rule.rawMaxMs = Math.ceil(result.rawMax * 1000) / 1000;
    rule.maxMs = maxMs;

    const rounded =
      maxMs !== Math.ceil(rawMaxMs) ? ` (formula ${rawMaxMs.toFixed(2)} → ${maxMs})` : "";
    const outlierNote =
      result.outliers.length > 0
        ? `, dismissed ${result.outliers.length} outlier(s), raw max ${result.rawMax.toFixed(1)} ms`
        : "";
    console.log(
      `[update] ${ruleKey(rule)}: baseline=${rule.baselineMs}ms → maxMs=${maxMs}ms${rounded}${outlierNote}`,
    );
    console.log(`         ${result.method}`);
  }

  const tokenizeSamples = [];
  for (const report of reports) {
    for (const bench of report.results) {
      const lineCount = parseLineCount(bench.name);
      if (
        !bench.name.startsWith("tokenize ") ||
        !lineCount ||
        lineCount < (derivedDefaults.minLines ?? 500)
      ) {
        continue;
      }
      tokenizeSamples.push({
        name: bench.name,
        p995: bench.p995 / lineCount,
        moe: bench.moe / lineCount,
        report: report.source,
      });
    }
  }

  if (tokenizeSamples.length > 0) {
    const maxMsPerLine = computeTokenizePerLineThreshold(
      tokenizeSamples,
      formula,
      derivedDefaults,
      { conservative },
    );

    config.derived ??= {};
    config.derived.tokenize = {
      minLines: derivedDefaults.minLines,
      absoluteFloorMsPerLine: derivedDefaults.absoluteFloorMsPerLine,
      maxMsPerLine,
    };
    console.log(`[update] derived.tokenize.maxMsPerLine=${maxMsPerLine}`);
  }

  config.metric = "p995";
  config.formula = formula;
  config.aggregation = {
    mode: conservative ? "max" : "robust",
    description: conservative
      ? "baseline = global max p995 across reports"
      : "Per-benchmark maximum p99.5 after IQR outlier removal across reports.",
  };

  const { failures, outlierWarnings } = verifyReports(reports, config, outlierKeys);

  if (outlierWarnings.length > 0) {
    console.log("");
    console.log(
      `${outlierWarnings.length} dismissed outlier(s) exceed the new threshold (expected):`,
    );
    for (const warning of outlierWarnings) {
      const unit = warning.unit ?? "ms";
      console.log(
        `  - [outlier] ${warning.name}: ${warning.p995.toFixed(3)} ${unit} > ${warning.limit} ${unit}`,
      );
    }
  }

  if (failures.length === 0) {
    writeFileSync(thresholdsPath, `${JSON.stringify(config, null, 2)}\n`);
    console.log(`Wrote ${config.thresholds.length} threshold rule(s) to ${thresholdsPath}`);
    console.log(`All non-outlier measurements from ${reports.length} reports pass.`);
    return;
  }

  console.error(`${failures.length} measurement(s) exceed updated thresholds:`);
  for (const failure of failures) {
    const unit = failure.unit ?? "ms";
    console.error(
      `  - [${failure.report}] ${failure.name}: ${failure.p995.toFixed(3)} ${unit} > ${failure.limit} ${unit}`,
    );
  }
  process.exit(1);
}

main();
