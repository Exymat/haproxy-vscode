# Contributing to HAProxy Language Support

[Report a problem](#report-a-problem) · [Build and test](#build-and-test) · [Screenshots](#readme-screenshots) · [Packaging](#packaging) · [Performance](#performance) · [Language data](#language-data) · [Upstream checks](#upstream-validation)

## Report a problem

[Report vulnerabilities privately](SECURITY.md). For other issues, use the [bug report form](https://github.com/Exymat/haproxy-vscode/issues/new?template=bug.yml).

- Include the smallest config that reproduces the problem. Remove credentials, private keys and customer data. Keep section headers, directive order and file boundaries intact.
- Give the steps, expected result and actual message or edit. For diagnostics, include the code from **Problems** and, if available, the result of `haproxy -c` or `hapee-lb -c` with the target binary.
- Include the extension, VS Code and OS versions, the active HAProxy release and edition, and relevant `files.associations`. For cross-file issues, add the folder layout and redacted output of **HAProxy: Show Workspace Index Status**.

## Build and test

Use **Node.js 24 or later**. Run commands from `haproxy-vscode/`. The bundled schemas and fixtures are enough for ordinary development.

```sh
npm ci
npm run compile
```

In VS Code, choose **Run HAProxy Extension** in Run and Debug. In the Extension Development Host, open a copy of [syntax.cfg](docs/fixtures/syntax.cfg) and check that hovering over `default_backend` shows its documentation. For repeated builds, use `npm run watch`. A full compile cleans `out/` first.

### Choose a test for your change

- **Editor behavior.** Add a focused regression under [test/unit](test/unit). For example, to work on rule ordering, run `npm run test:unit -- test/unit/diagnostics/ruleFlowDiagnostics.test.ts`. Check that the new case fails before the fix and passes afterwards.
- **Activation, commands or workspace events.** Use the [integration tests](test/README.md). For a cross-file change, try `npm run test:integration -- --shard workspace`. The first run may download VS Code.
- **Missing keyword or incorrect syntax for one release.** Check [where the language data comes from](#language-data) before changing a provider.
- **Documentation.** Check relative links and image descriptions in the rendered Markdown. Keep the [README](README.md) useful on its own. Use the [editing](docs/editing.md), [workspace](docs/workspaces.md), [diagnostics](docs/diagnostics.md) and [settings](docs/settings.md) guides for reproducible examples and reference material.

### Before opening a pull request

For code changes, run the checks below. `npm test` runs both Vitest and the VS Code integration suite.

```sh
npm run lint
npm run format:check
npm run typecheck
npm test
```

Describe the behavior change and how you tested it. For UI changes, show the result. For release-specific fixes, include the affected version and edition.

[CI results](https://github.com/Exymat/haproxy-vscode/actions/workflows/test.yml) · [Coverage](https://codecov.io/gh/Exymat/haproxy-vscode)

## README screenshots

### Preview without replacing published images

Run this in a graphical desktop session. Playwright launches a pinned VS Code build through `@vscode/test-electron`, downloading it on first use. Leave the capture windows alone while the script runs.

```sh
npm run screenshots -- --preview --only backend-preview,signature-help
```

Open `.vscode-test/screenshots/index.html`. Check that the target line and the entire popup are legible at README width. Omit `--only` to preview every scene, including both GIFs. Watch each animation loop. Fonts and shortcut labels can vary by platform.

### Update selected images

Use the filenames without extensions. Removing `--preview` writes to [docs/images](docs/images) once all requested scenes succeed.

```sh
npm run screenshots -- --only backend-preview,signature-help
git diff --stat -- docs/images
```

**`npm run screenshots` replaces the full set.** Use it when the whole gallery needs refreshing.

To add a scene, create a small [fixture](docs/fixtures) and register the interaction and expected UI in [scripts/screenshots.mjs](scripts/screenshots.mjs). The script copies fixtures into temporary workspaces. Completion and signature examples use a separate profile with diagnostics disabled so incomplete input stays readable.

## Packaging

To reproduce the CI package check, write a local VSIX and inspect its contents.

```sh
npm run package -- --no-dependencies --out haproxy-test.vsix
npm run verify:vsix -- haproxy-test.vsix
```

Prepublish compiles the extension and checks bundled assets. The inventory check examines the resulting archive. To test it manually, run **Extensions: Install from VSIX** in a test profile. Check the README images and follow the guide links to GitHub. The guides and example configs are excluded from the VSIX.

## Performance

Use `npm run bench:ci` for fixture verification and [workload limits](test/bench/thresholds.json). Use `npm run bench:integration` for [extension host timings](test/bench/perf-integration-thresholds.json), including first completion, hover and diagnostics after opening a large file.

The 24,000-line stress tests raise the normal 4,000-line cutoffs. When investigating a slow file, record which [limits](docs/settings.md#diagnostics-and-symbols) were active. See [performance checks](test/README.md#performance-checks) for filtered reports and calibration.

## Language data

[haproxy-schema](https://github.com/Exymat/haproxy-schema) generates the data in [schemas](schemas) and [syntaxes](syntaxes). Fix the generator or its inputs when the generated files are wrong. [HAProxy Extra Versions](https://github.com/Exymat/haproxy-extra-versions) supplies additional release bundles.

- **Community** combines each release's `configuration.txt` with a keyword dump from `haproxy -dKall`. Look for rule actions in section 4.2 of the 2.6 and 2.8 manuals and sections 4.3 and 4.4 in later manuals.
- **Enterprise** uses the matching Community keyword dump, the HAPEE core manual and a maintained overlay for modules such as WAF, SAML and OIDC. A keyword documented only in a module manual may be missing from the overlay. There is no separate `hapee-lb -dKall` input. See [NOTICE](NOTICE) for sources and licenses.

### Regenerating schemas

For a Community change, put `haproxy-schema/` beside this repository and the matching source tree at `../haproxy_git/haproxy-3.2/` for the example below. Use the [generator's Python environment](https://github.com/Exymat/haproxy-schema). From `haproxy-vscode/` in PowerShell, regenerate one release first.

```powershell
$env:PYTHONPATH = (Resolve-Path "../haproxy-schema").Path
npm run generate:schema:3.2
npm run compile
npm run test:grammar-coverage
```

Review changes in **both repositories**. Generation also writes coverage and metadata provenance in `haproxy-schema`.

- Refresh a keyword dump only when needed. `npm run generate:dkall:3.2` requires a matching DEBUG build.
- `npm run generate:schema:hapee` uses `uv` to regenerate all Enterprise releases and normalize generated JSON. If a checksum changes, review the upstream manual before updating the pin.
- `npm run generate:schema` rebuilds TypeScript types and all Community and Enterprise artifacts. It needs source trees for 2.6, 2.8, 3.0, 3.2 and 3.4.

### Upstream validation

After compiling, choose the check that answers your question. These checks use the upstream trees under `../haproxy_git/`.

- `npm run test:upstream` scans upstream examples for diagnostics and highlighting issues.
- `node scripts/compare-haproxy-c.mjs --version 3.2` compares extension diagnostics with `haproxy -c`. Check the local binary version first. The default command is `haproxy` or `wsl haproxy` on Windows.
- `npm run compare:haproxy:matrix` checks `tests/conf` and `examples` for every supported release with the configured runtime. For a matching image per release, use `npm run compare:haproxy:docker:matrix`.

`npm run test:all` combines compilation, grammar coverage, unit and integration tests, upstream scans and the comparison matrix. To run the schema project's pytest suite alongside the extension tests, use `../haproxy-schema/scripts/test-all.ps1` in PowerShell.
