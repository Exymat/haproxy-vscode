# Test Layout

The fast unit suite runs with Vitest through `npm run test:unit` and includes
`test/unit/**/*.test.ts`. Keep tests in the folder that owns the behavior:

- `diagnostics/`: diagnostic pipeline, suppression, section, argument, reference, and unused-symbol checks.
- `completion/`: completion dispatch, handlers, docs, and symbol-reference completions.
- `hover/`: hover dispatch, handlers, formatting, and hover-specific helpers.
- `symbolIndex/` and `workspaceSymbolIndex/`: in-document and workspace symbol graph behavior.
- `extension/`: activation, providers, settings, status bar, version selection, output, and mocked VS Code lifecycle behavior.
- `syntax/`: grammar, TextMate highlighting, line isolation, and fixture smoke tests.
- `formatting/`, `navigation/`, `schema/`, `parser/`, and `core/`: focused subsystem tests that do not fit the categories above.

Use `test/helpers` for shared test building blocks. Keep domain-only helpers next
to their tests. Tests that need the VS Code API mock should import from
`test/helpers/vscode` rather than importing `test/__mocks__/vscode` directly.

Avoid catch-all coverage files. If a branch needs a regression test, place it in
the owning subsystem and name the behavior being protected. Fixture-wide checks
should be explicit smoke or contract tests, not substitutes for focused unit
coverage.

The VS Code/Electron integration suite is intentionally small. Keep it for
extension-host contracts that Vitest cannot prove: activation, contributed
commands, real document lifecycle, settings propagation, multi-root workspace
settings, and one or two provider command smoke paths. Provider behavior
matrices belong in Vitest. When iterating on a specific integration shard, pass
`--shard` to the integration runner:

```bash
npm run test:integration -- --shard smoke
npm run test:integration -- --shard workspace
npm run test:integration -- --shard settings
```

## Performance checks

Run `npm run bench:report` for a full Vitest report in `scripts/reports/bench-latest.json`. Run `npm run bench:check` to check all configured limits and detect new workloads without thresholds. For a filtered run, pass its report directly to `node scripts/check-bench-thresholds.mjs <report.json>`.

CI latency checks run from the Benchmarks workflow on a weekly schedule and on manual dispatch. Every-commit Test verifies generated fixtures and threshold files.

After reviewing timing changes, use `npm run bench:update-thresholds` to calibrate from the latest complete local report. To combine multiple complete reports from the same suite, pass them with `npm run bench:update-thresholds -- report1.json report2.json` or use `npm run bench:update-thresholds -- --downloads` for extracted CI artifacts. Use `--prune` only when removing or renaming cases. The updater rejects failed, incomplete, and mismatched suites before writing.

Each guarded workload gets its own limit. The updater uses the highest retained p99.5 plus the largest of 1 ms, 25% of that latency, and the statistical margin, then rounds up. With five or more reports it filters upper outliers using the interquartile range. Use `--conservative` to retain every run. Full-recompute diagnostic comparisons and line-counted fixtures under 500 lines are informational. Large tokenization cases also have a per-line limit.
