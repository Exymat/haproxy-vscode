# HAProxy Language Support

[![VS Code Marketplace](https://vsmarketplacebadges.dev/version/Exymat.haproxy-config.svg)](https://marketplace.visualstudio.com/items?itemName=Exymat.haproxy-config)
[![Open VSX](https://img.shields.io/open-vsx/v/Exymat/haproxy-config)](https://open-vsx.org/extension/Exymat/haproxy-config)
[![Open VSX downloads](https://img.shields.io/open-vsx/dt/Exymat/haproxy-config?label=open%20vsx%20downloads)](https://open-vsx.org/extension/Exymat/haproxy-config)
[![CI](https://github.com/Exymat/haproxy-vscode/actions/workflows/test.yml/badge.svg?branch=main)](https://github.com/Exymat/haproxy-vscode/actions/workflows/test.yml)
[![Coverage](https://codecov.io/gh/Exymat/haproxy-vscode/branch/main/graph/badge.svg)](https://codecov.io/gh/Exymat/haproxy-vscode)
[![License](https://img.shields.io/github/license/Exymat/haproxy-vscode)](LICENSE)

**Schema-driven language support for HAProxy configuration files** in Visual Studio Code and compatible editors.

Open a HAProxy configuration and get syntax highlighting, context-aware completion, inline documentation, log-format intelligence, schema-based diagnostics, **rename symbol**, **symbol hover on references**, **go to definition** and **find all references** (including cross-file navigation and rename when the workspace graph is active), document formatting, and section outline — all tuned to the HAProxy release you run in production. Community LTS **2.6**, **2.8**, **3.0**, **3.2**, and **3.4** are supported, plus HAProxy Enterprise (HAPEE) LTS **2.6r1**, **2.8r1**, **3.0r1**, **3.2r1**, and **3.4r1**.

Need another release? The optional **HAProxy Extra Versions** extension (`Exymat.haproxy-extra-versions`) adds the odd-numbered releases since 2.5, the end-of-life 2.4 LTS, and the 3.6 development branch. They appear in the same version picker and use the features described here.

---

## Features

### Syntax highlighting

Colorization is generated from HAProxy's own keyword inventory (`haproxy -dKall`), not hand-maintained lists. Sections, directives, ACLs, sample expressions, and related constructs are scoped consistently across large configs.

![Syntax highlighting for sections, directives, and expressions](docs/images/syntax-highlight.png)

### Intelligent completion

Suggestions follow where you are in the file:

- **Global and section headers** (`global`, `defaults`, `frontend`, `backend`, `listen`, …), including partial matches on new top-level lines (`fron` → `frontend`)
- **Directives and keywords** valid for the current section
- **`option` / `default-server` values**, HTTP/TCP rule actions, ACL criteria
- **`bind` and `server` parameters**, stick-table keys, filter/trace arguments
- **Sample fetches and converters** inside expressions
- **Runtime variables** — names previously set with `set-var` / `set-var-fmt` (and standard scopes `proc.`, `sess.`, `txn.`, `req.`, `res.`, `check.`) inside `set-var(`, `unset-var(`, `var(`, and `%[var(`
- **Log-format aliases and flags** inside format strings (see **Log-format support** below)
- **Enum argument values** where the schema defines allowed choices (e.g. `mode tcp|http`)

Completion reloads immediately when you change the configured HAProxy version or edition.

![Context-aware completion for section directives](docs/images/completion-directives.png)

![Partial section header completion while typing](docs/images/partial-section-completion.png)

### Inline documentation

Hover any supported keyword to read summaries sourced from HAProxy's official `configuration.txt`. Many entries include a **link to the upstream HAProxy documentation** for the full reference. Conditional block directives (`.if`, `.elif`, `.else`, `.endif`) and status directives (`.diag`, `.notice`, `.warning`, `.alert`) are documented as well, and hovers distinguish section scope such as **Valid in sections: defaults, frontend, listen, backend** from mode scope such as **Valid in modes: tcp, http, log** when available.

- **`bind` / `server` line options** — nested sub-options (e.g. `source … interface`), manual ASCII tables rendered as markdown
- **Rule actions** — parenthesized actions (`set-var(...)`) and sample fetches (`req.hdr(...)`) show distinct documentation
- **Examples** from the manual where available
- **Symbol references** — hover a backend name, ACL, server, defaults profile, runtime variable (`var(txn.foo)` / `%[var(txn.foo)]`), or other indexed reference to preview the defining line or full section body in a code block, with a **Peek Definition** link
- **Inherited settings** — hover a proxy section header to see inherited `mode` and applicable timeout values, with links to their declarations. The hover follows `defaults` chains across indexed workspace files and omits settings overridden in the hovered section. When a proxy lacks preceding local defaults and omits `from`, the hover uses the last defaults section from a single candidate file. Multiple candidate files leave the implicit parent unresolved because the workspace index has no HAProxy load order.

![Hover documentation with signature and upstream doc link](docs/images/hover-documentation.png)

![Bind line option hover for alpn](docs/images/bind-server-hover-1.png)

![Server line option hover for source and nested sub-options](docs/images/bind-server-hover-2.png)

### Log-format support

Format strings in directives such as `log-format`, `error-log-format`, `unique-id-format`, `set-var-fmt`, and `log-format-sd` get dedicated language support:

- **Completion** of log-format aliases and `{+flag}` modifiers inside format strings
- **Hover** on aliases and flags (including combined modifiers like `{+Q+E}`)
- **Diagnostics** for unknown aliases or flags

![Log-format flag hover for {+Q}](docs/images/log-format1.png)

![Log-format alias hover for %t with upstream doc link](docs/images/log-format-2.png)

![Sample fetch hover inside set-var-fmt format string](docs/images/log-format-3.png)

### Real-time diagnostics

Catch common mistakes while you type:

| Category     | Examples                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| ------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Keywords     | Unknown directive, keyword used in the wrong section, **deprecated** keyword                                                                                                                                                                                                                                                                                                                                                                                           |
| Structure    | Nested `option` / parameter misuse; keywords marked `(!)` in anonymous `defaults`; modifier-prefixed directives/actions                                                                                                                                                                                                                                                                                                                                                |
| Arguments    | Missing or extra arguments for known statement shapes                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Expressions  | Invalid sample fetch / converter references, ACL-only criteria misuse                                                                                                                                                                                                                                                                                                                                                                                                  |
| Delimiters   | Unclosed or mismatched `()`, `[]`, `{}`, quotes on a line (e.g. `%[req.hdr(host)`)                                                                                                                                                                                                                                                                                                                                                                                     |
| Addresses    | Invalid bind/server/source/usesrc forms, MPTCP and address-prefix rules                                                                                                                                                                                                                                                                                                                                                                                                |
| Log format   | Unknown alias or flag inside format strings                                                                                                                                                                                                                                                                                                                                                                                                                            |
| Context      | Mode-aware `wrong-context` checks for directives/options that only apply to specific modes                                                                                                                                                                                                                                                                                                                                                                             |
| Rules        | Unknown or **deprecated** `http-request` / `tcp-request` action, unknown `use-service` target                                                                                                                                                                                                                                                                                                                                                                          |
| Symbols      | Missing ACL, backend, cache, userlist, resolvers, peers, defaults profile, or runtime variable (`missing-reference`); duplicate named section across workspace files (`duplicate-section`); a frontend and backend sharing a name on HAProxy 3.2+ (`proxy-name-collision`, error from 3.3); duplicate `server` or `server-template` names in one backend or listen (`duplicate-server`), with a quick fix that renames a later copy or deletes an identical later line |
| Entry points | Frontend or listen without `bind` / `bind-process` and no inherited bind in the same file (`no-bind-entry-point`)                                                                                                                                                                                                                                                                                                                                                      |

Diagnostics are **schema-based** — they help you write valid-looking config faster, but they do **not** replace `haproxy -c` for a full syntax check. Context checks use the effective runtime mode inferred from your section/config flow, but you should still validate with your real binary before deploying.

When a file exceeds `haproxy.diagnostics.maxLines` (default 4,000), diagnostics are skipped and the status bar shows **HAProxy diagnostics capped**. Symbol and workspace index caps already use the same kind of warning. Defaults stay at 4,000; raise `diagnostics.maxLines` only after measuring the cost on your configs.

Suppress a specific same-line diagnostic with `# haproxy: ignore=<code>`, for example `# haproxy: ignore=unknown-action` or `# haproxy: ignore=unknown-action,unknown-keyword`. This is useful for third-party or runtime module keywords that the selected community or HAPEE schema does not include, and diagnostics offer a Quick Fix to add or extend the ignore comment automatically.

Diagnostics also offer Quick Fixes where the edit is mechanical: replace an unknown name with a close match, rewrite a removed keyword to the replacement named by the diagnostic, close an unclosed delimiter, insert `mode http` or an `expose-*` flag, remove an empty argument or an unused `expose-experimental-directives`, stub a missing backend or ACL, rename a duplicate server, and delete an unused ACL. Version-specific fixes follow the selected HAProxy schema and can be removed when that release is no longer supported.

**Missing-reference warnings** (on by default via `haproxy.diagnostics.missingReferences`) flag named references with no matching definition — ACLs, backends, cache, userlist, resolvers, peers, named defaults profiles, and runtime variables (`var(...)` / `unset-var(...)`). When the workspace symbol graph is active, definitions in other indexed `.cfg` files satisfy the reference; environment variables are never flagged (external `$VAR` names without a `setenv` in the graph simply have no jump target).

**Unused symbol hints** (on by default via `haproxy.diagnostics.unusedSymbols`) fade unused ACL lines (full-line), unused `set-var` / `set-var-fmt` lines, and unreferenced section blocks (backends, named defaults, cache, userlist, resolvers, peers) — similar to unused-code hints in Ty or Pylance. Server lines are not flagged; `use-server` is optional and pool members are valid without it. Frontends and listens without a `bind` or `bind-process` directive (including inherited defaults in the same file) are reported as **warnings** because they cannot accept connections. When the workspace symbol graph is active, a backend referenced from another file is not reported as unused. With the graph disabled or over configured limits, analysis falls back to the current file only. The graph indexes workspace files by glob — it does **not** follow HAProxy `include` directives or detect runtime-only references (including variables set or read from Lua).

![Wrong-section diagnostic with inline directive help](docs/images/diagnostics-wrong-section.png)

![Unclosed delimiter diagnostic on a sample expression](docs/images/delimiter-diagnostic.png)

![Unused ACL and unreferenced backend section hints](docs/images/unused-symbols.png)

### Document formatting

Run **Format Document** (or enable format-on-save) to normalize layout according to HAProxy's configuration file rules:

- Section headers (`global`, `frontend`, …) stay left-aligned; directives inside a section are indented consistently.
- Comments and quoted strings are preserved; inline `#` comments stay on the same line.
- Optional blank lines are inserted before each new section header.
- Multiple blank lines between sections collapse to one; trailing blank lines at end of file are removed.
- Line endings default to LF (Unix); configurable as LF, CRLF, or preserve existing — see **Settings** below.
- **Format Selection** preserves intra-line spacing in the selected range for minimal diffs while still normalizing section indent.

Indent style (4 spaces, 2 spaces, or tab), blank-line behavior, and line endings are configurable — see **Settings** below.

![Format Document normalizing section layout and blank lines](docs/images/format-document.gif)

### Outline and folding

Navigate large configs with built-in structure support:

- **Outline** — lists every top-level section (`frontend www`, `backend api`, …) so you can jump quickly.
- **Folding** — collapse a section's body while keeping its header visible.

![Outline view and section folding](docs/images/outline-folding.gif)

### Workspace symbol graph

Split HAProxy layouts — separate files for frontends, backends, ACLs, or shared defaults — are indexed into a **workspace symbol graph** (on by default via `haproxy.workspaceSymbols.enabled`):

- **Discovery** — matches workspace `.cfg` files using `haproxy.workspaceSymbols.include` (default `**/*.cfg`), excluding common build/vendor paths. In a multi-root workspace, each VS Code folder is a separate graph with its own file/line/byte limits
- **Cross-file Go to Definition and Find References** — jump from `use_backend api` in one file to `backend api` in another, or from `$FOO` to `setenv FOO`; reference lists include usages across indexed files
- **Cross-file symbol diagnostics** — missing-reference and unused-section checks consult workspace definitions, so a backend, named section, or `setenv` used only from another file is not flagged
- **Duplicate section warnings** — warns when the same named frontend, backend, listen, defaults profile, cache, userlist, resolvers, or peers block is defined in more than one indexed file
- **Limits and fallback** — when disabled or when configured opt-in file, line, or byte limits are exceeded for a VS Code workspace folder, navigation, rename, and symbol diagnostics in that folder fall back to single-file behavior

The graph rebuilds after workspace file changes (debounced via `haproxy.workspaceSymbols.debounceMs`). It indexes files on disk in the workspace — not HAProxy `include` paths.

#### Glob discovery vs HAProxy `-f` load order

The workspace symbol graph is built from **VS Code glob patterns** (`haproxy.workspaceSymbols.include`, optional `haproxy.workspaceSymbols.roots`, and `exclude`). This is **not** the same as the file list HAProxy loads with `haproxy -f file` or `haproxy -f /etc/haproxy.d/`:

|                      | Workspace graph                             | HAProxy process                                   |
| -------------------- | ------------------------------------------- | ------------------------------------------------- |
| File discovery       | VS Code globs under workspace folders       | Explicit `-f` paths and directories               |
| Load order           | All matching files indexed together         | Order of `-f` arguments matters                   |
| `include` directives | Not followed                                | HAPEE / some layouts follow includes              |
| Fragment files       | Need section headers in each indexed `.cfg` | Can be spliced after a file that opened a section |

Use `haproxy.workspaceSymbols.roots` to narrow discovery **inside** a workspace folder to known config trees (for example `haproxy.d` or `etc/haproxy`). It does not create a separate graph per subdirectory; put independent configs in separate VS Code workspace folders. Narrow `include` when unrelated `.cfg` files share names and would collide on cross-file rename.

Run **HAProxy: Show Workspace Index Status** to see the active folder, indexed file count, include/exclude/roots filters, and any fallback reason.

For extensionless fragments, add a matching glob to `haproxy.workspaceSymbols.include`. For example, `["**/*.cfg", "**/haproxy.d/**/*"]` also discovers files such as `haproxy.d/default` and `haproxy.d/backends/api`.

### Go to definition, find references, and rename

Jump across related config with standard editor navigation (**Go to Definition**, **Go to References**, **Rename Symbol**, peek view):

- **Frontends / backends / listen** — `use_backend`, `default_backend`, and section headers link to the matching proxy section; **Go to Definition** on a section highlights the full section body, not just the header line
- **ACLs** — definitions and uses in `if` / `unless` conditions within the same section (including negated forms like `!is_api`), chained implicit-AND references (`if is_static !is_image`), inline `{ … }` conditions, and compound `&&` / `||` expressions
- **Servers** — `server` lines and `use-server` references inside a backend or listen
- **Defaults profiles** — `defaults … from <profile>` links to the named profile
- **Filters, cache, userlist, resolvers, peers** — section and statement definitions indexed from the schema
- **Environment variables** — `setenv` / `presetenv` definitions and references from `unsetenv` / `resetenv`, double-quoted `$VAR` / `${VAR}` / `${VAR-default}` / `${VAR-sub}`, and `env(VAR)` sample fetches. With the workspace graph active, Go to Definition, Find References, and Rename follow those names across indexed `.cfg` files
- **Runtime variables** — `set-var` / `set-var-fmt` definitions and `var(...)` / `%[var(...)]` / `unset-var(...)` references (file-wide and across the workspace graph). Hover on the name peeks the defining `set-var` line; hover on `set-var` / `var` still shows action and fetch docs
- **Rename Symbol** (F2) — with the workspace graph active, rename updates matching definitions and references across indexed `.cfg` files for backends, ACLs, defaults profiles, servers, filters, environment variables, runtime variables, and related named sections. Invalid names and same-scope collisions (including an existing name in another indexed file) are rejected. While the owning folder graph is building, rename asks you to retry instead of applying a partial edit

Reference resolution is **schema-driven** via reference patterns in the bundled language data, not hardcoded heuristics. With the workspace graph active, definitions, references, and rename can span multiple `.cfg` files. Narrow scope with `haproxy.workspaceSymbols.include` or disable workspace symbols when independent configs share names — duplicate section names across unrelated files can make cross-file rename affect more than you intend. When the graph is disabled or over configured limits, rename falls back to the current file

![Find references for a backend used from a frontend](docs/images/febe-findreferences.png)

![Go to definition and references for ACL definitions and uses](docs/images/acl-findreferences.png)

---

## Getting started

Requires VS Code 1.85 or later.

1. **Install** the extension from the Marketplace (or load a `.vsix` locally).
2. **Open** a HAProxy config. The language is selected from the file contents. A column-0 `frontend` or `backend` line, or a hyphenated section such as `http-errors`, is enough. `global`, `defaults`, `listen`, and `peers` count when a later line is a HAProxy directive (`daemon`, `mode http`, `bind`, `peer`, and similar). Comment lines and `.if` preambles before that section are ignored. `#` line comments, bracket matching, and auto-closing pairs are enabled. To force every `.cfg` file, set `"*.cfg": "haproxy"` in `files.associations`. For cross-file navigation and workspace symbol diagnostics, open a **workspace folder** containing your `.cfg` files.
3. **Choose your HAProxy version and edition** so completion, hover, diagnostics, formatting, and highlighting match your deployment (see below).

No extra runtime is required for day-to-day editing — schemas and grammars ship with the extension. If bundled schema or language data fails to load, the extension shows a one-time error notification.

---

## HAProxy version and edition

Pick the community or Enterprise release that matches the binaries you operate:

| Version | Community     | HAPEE     |
| ------- | ------------- | --------- |
| **3.2** | Yes (default) | **3.2r1** |
| **3.4** | Yes           | **3.4r1** |
| **3.0** | Yes           | **3.0r1** |
| **2.8** | Yes           | **2.8r1** |
| **2.6** | Yes           | **2.6r1** |

HAPEE (HAProxy Enterprise) is a separate edition of the matching LTS: pick **3.4 HAPEE** (or 2.6 / 2.8 / 3.0 / 3.2 HAPEE) in the version picker, or set `haproxy.edition` to `hapee`. That loads the `haproxy-X.Yr1` schema, language data, and TextMate grammar, including core Enterprise syntax and release-gated modules (WAF, response-body injection, UDP, SAML, Captcha, Bot Management, OIDC, RHI, OpenTelemetry, 51Degrees update, and certificate-store updates).

HAPEE completeness is bounded: schemas are built from the Enterprise **core configuration manual** plus a hardcoded **module overlay**. There is no HAPEE `hapee-lb -dKall` dump, and optional module manuals are not fully ingested. Keywords that exist only on a module reference page can still be missing until the overlay is updated. Diagnostics remain schema-based and do not replace `hapee-lb -c`.

Schemas for **2.6** and **2.8** are generated from the legacy `configuration.txt` layout (actions listed under each ruleset in §4.2 rather than §4.3/§4.4). Completion, diagnostics, and hover reflect keywords available in that release.

**Ways to change version and edition:**

- **Status bar** — click **HAProxy** while a `.cfg` file is active.
- **Command Palette** — run **HAProxy: Select HAProxy Version and Edition**.
- **Settings** — set **HAProxy: Version** (`haproxy.version`) and **HAProxy: Edition** (`haproxy.edition`).

Completion, diagnostics, hover, and highlighting update as soon as the setting changes. Syntax highlighting switches the active TextMate grammar (`haproxy-3.2` vs `haproxy-3.2r1`) without reloading the window.

![Quick-pick to select the HAProxy release and edition](docs/images/version-select.png)

---

## Settings

| Setting                                         | Default         | Description                                                                                                                                                                                                                          |
| ----------------------------------------------- | --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `haproxy.version`                               | `3.2`           | HAProxy release used for completion, diagnostics, hover, and syntax highlighting. Pair with `haproxy.edition` for HAPEE.                                                                                                             |
| `haproxy.edition`                               | `community`     | `community` or `hapee`. HAPEE loads Enterprise schema, language, and grammar files (`haproxy-X.Yr1`) for 2.6–3.4.                                                                                                                    |
| `haproxy.diagnostics.enabled`                   | `true`          | Turn off if opening very large `.cfg` files feels slow                                                                                                                                                                               |
| `haproxy.diagnostics.debounceMs`                | `500`           | Delay after edits before recomputing diagnostics (100-5000 ms)                                                                                                                                                                       |
| `haproxy.diagnostics.maxLines`                  | `4000`          | Skip diagnostics above this line count to limit memory use. The status bar shows **HAProxy diagnostics capped** when the active file is skipped. Raise the limit for a large-config profile if you need diagnostics on bigger files. |
| `haproxy.symbols.maxLines`                      | `4000`          | Skip per-document symbol indexing above this line count; navigation, rename, symbol completion, and semantic highlighting are disabled for larger files.                                                                             |
| `haproxy.diagnostics.deprecatedWarnings`        | `true`          | Warn on directives and rule actions marked `(deprecated)` in the official docs. Warnings are suppressed when `global` contains `expose-deprecated-directives`.                                                                       |
| `haproxy.diagnostics.unusedSymbols`             | `true`          | Hint and fade unused ACL lines, unused `set-var` / `set-var-fmt` lines, and unreferenced section blocks in the current file (Ty-style unnecessary-code styling). Turn off if you prefer a cleaner Problems panel.                    |
| `haproxy.diagnostics.missingReferences`         | `true`          | Warn when a named reference (ACL, backend, cache, userlist, resolvers, peers, defaults profile, runtime variable) has no definition in the current file or workspace graph.                                                          |
| `haproxy.workspaceSymbols.enabled`              | `true`          | Build a workspace-level symbol graph for cross-file navigation and symbol diagnostics across split `.cfg` layouts.                                                                                                                   |
| `haproxy.workspaceSymbols.include`              | `["**/*.cfg"]`  | Glob patterns for HAProxy files included in the workspace symbol graph.                                                                                                                                                              |
| `haproxy.workspaceSymbols.exclude`              | see description | Glob patterns excluded from workspace indexing (default: `.git`, `node_modules`, `dist`, `out`, `vendor`).                                                                                                                           |
| `haproxy.workspaceSymbols.roots`                | `[]`            | Optional subdirectory prefixes inside each VS Code workspace folder (for example `haproxy.d`). Empty means the whole folder. Multi-root folders already get separate graphs; this does not follow HAProxy `-f`.                      |
| `haproxy.workspaceSymbols.maxFiles`             | `500`           | Optional maximum indexed files per VS Code workspace folder; `0` means unlimited.                                                                                                                                                    |
| `haproxy.workspaceSymbols.maxTotalLines`        | `200000`        | Optional maximum total indexed lines per VS Code workspace folder; `0` means unlimited.                                                                                                                                              |
| `haproxy.workspaceSymbols.maxFileBytes`         | `2097152`       | Optional maximum bytes per indexed HAProxy file (2 MiB); `0` means unlimited.                                                                                                                                                        |
| `haproxy.workspaceSymbols.maxTotalBytes`        | `52428800`      | Optional maximum total indexed bytes per workspace folder (50 MiB); `0` means unlimited.                                                                                                                                             |
| `haproxy.workspaceSymbols.maxLineBytes`         | `65536`         | Optional maximum encoded bytes per line in an indexed file; `0` means unlimited.                                                                                                                                                     |
| `haproxy.workspaceSymbols.debounceMs`           | `750`           | Delay after workspace file changes before rebuilding the symbol graph (100-10000 ms).                                                                                                                                                |
| `haproxy.format.enabled`                        | `true`          | Enable **Format Document** for HAProxy configs                                                                                                                                                                                       |
| `haproxy.format.indent`                         | `spaces-4`      | Indentation inside sections: `spaces-4`, `spaces-2`, or `tab`                                                                                                                                                                        |
| `haproxy.format.insertBlankLineBetweenSections` | `true`          | Insert a blank line before each new section header when formatting                                                                                                                                                                   |
| `haproxy.format.lineEnding`                     | `lf`            | Line endings on format: `lf` (Unix, default), `crlf` (Windows), or `preserve` (leave unchanged)                                                                                                                                      |

The extension also raises `editor.maxTokenizationLineLength` for HAProxy files so long `server` / `bind` lines tokenize correctly.

Pre-0.12 settings `haproxy.format.indentStyle` and `haproxy.format.indentSize` are still honored as a fallback when `haproxy.format.indent` is unset.

![Extension settings in the VS Code Settings UI](docs/images/settings.png)

---

## Commands

| Command                                         | Description                                                                |
| ----------------------------------------------- | -------------------------------------------------------------------------- |
| **HAProxy: Select HAProxy Version and Edition** | Quick-pick between community 2.6–3.4 and HAPEE 2.6r1–3.4r1                 |
| **HAProxy: Open Workspace Symbol Settings**     | Opens workspace symbol graph settings (`include`, `roots`, caps, debounce) |

---

## How it works

Language data is built offline from upstream sources:

1. **`configuration.txt`** — descriptions and documentation structure per community HAProxy release.
2. **`haproxy -dKall`** — the complete keyword list emitted by the matching OSS binary.
3. **HAPEE configuration manuals** — Enterprise HTML for 2.6r1–3.4r1, merged on top of the OSS base.
4. **HAPEE module overlay** — hardcoded optional-module syntax that the core manuals omit. HAPEE generation uses the matching OSS `-dKall` dump; it does not run a HAPEE binary, and it does not ingest every module reference page.

Those inputs are merged into JSON schemas, completion/hover payloads, and TextMate grammars (see the companion [**haproxy-schema**](https://github.com/Exymat/haproxy-schema) repository). The VS Code extension loads the bundled artifacts for the version and edition you select — no Python or local HAProxy install needed to **use** the extension.

---

## Performance

The extension skips diagnostics and symbol indexing above **4,000 lines** by default. When diagnostics are skipped, the status bar shows **HAProxy diagnostics capped**. The 24,000-line stress tests raise the relevant limits to measure work on oversized files. For example, on Windows with Node.js 26, a single-line edit in `large-valid.cfg` took a median **13 ms** to revalidate with symbol indexing capped, compared with **407 ms** for a full recomputation. With unused-symbol hints and indexing enabled on the whole file, the same edit took **40 ms**. These timings exclude the editor's debounce delay.

- **Startup** measures parallel schema and language-data loading for every shipped HAProxy Community and Enterprise version. Cold runs clear the extension caches between samples. A warm run uses the cached default bundle.
- **Editing** compares the same alternating edits with and without parse and diagnostics caches. The suite also measures rule-flow checks, formatting, symbol indexing, and workspace updates.
- **Editor providers** measure single requests, including completion and hover on fresh and cached documents, signature help, navigation, folding, semantic tokens, and rename.
- **Highlighting** measures a full pass with the shipped TextMate grammar. The grammar loads before timing, and each line receives the previous line's state. VS Code typically retokenizes only the affected lines during editing.

Run `npm run bench:ci` to verify fixtures, measure the suite, and check p99.5 latency against [the per-workload limits](test/bench/thresholds.json). The report includes full recomputes and short fixture comparisons. Run `npm run bench:integration` for [VS Code host budgets](test/bench/perf-integration-thresholds.json) covering activation through first completion, hover, and opening a large file through publication of diagnostics.

CI latency checks run from the [Benchmarks](https://github.com/Exymat/haproxy-vscode/actions/workflows/benchmarks.yml) workflow on a weekly schedule and on manual dispatch. Every-commit Test verifies generated fixtures and threshold files.

---

## Report issues

Found a false positive, missing completion, or wrong hover text? Open an issue on [GitHub](https://github.com/Exymat/haproxy-vscode/issues).

**Required information** — issues without these details are hard to reproduce and may be closed:

1. **Offending config** — paste the exact line(s) or a minimal snippet that triggers the problem (redact secrets; keep structure intact).
2. **Error or unexpected behavior** — copy the full diagnostic message from the Problems panel, or describe what you expected vs. what happened (e.g. no squiggle, wrong completion list).

**Helpful context** (include when relevant):

- **HAProxy: Version** (`haproxy.version`) and **HAProxy: Edition** (`haproxy.edition`) — e.g. `3.2` community or `3.2` HAPEE
- Extension version and editor (VS Code version)
- Whether `haproxy -c` accepts or rejects the same config on your binary

---

## Contributing

The extension repo is **self-contained for CI**: unit and integration tests use bundled schemas under `schemas/` and config snippets under `test/fixtures/`. No sibling checkout is required to run `npm test` or `npm run test:coverage`.

Schema generation and upstream config corpus validation live in the companion [**haproxy-schema**](https://github.com/Exymat/haproxy-schema) repository. Optional monorepo checkouts are only for regeneration and extended local validation:

```
parent/
  haproxy-vscode/     # this extension (CI runs here)
  haproxy-schema/     # schema & grammar generator (python -m haproxy_schema)
  haproxy_git/        # optional: upstream HAProxy trees for regeneration & test:upstream
    haproxy-2.6/
    haproxy-2.8/
    haproxy-3.0/
    haproxy-3.2/
    haproxy-3.4/
```

### Extension

From `haproxy-vscode/`:

```powershell
npm install
npm run compile
```

`compile` only builds TypeScript. HAProxy version-specific schema/language data is loaded at extension startup from `haproxy.version` (default `3.2`) and `haproxy.edition` (default `community`), and grammar switching is handled by the extension when the version or edition changes.

Use **Run HAProxy Extension** in the Run and Debug view after compiling.

Lint and format (enforced in CI):

```powershell
npm run lint
npm run format:check
npm run format    # auto-fix formatting
```

```powershell
npm test
```

Runs Vitest unit tests and VS Code Extension Development Host integration tests. Tests load bundled schemas and fixtures from `test/fixtures/` (including curated upstream snippets in `test/fixtures/golden/`). Set `HAPROXY_VSCODE_VERSION=minimum` to run the integration suite on the `engines.vscode` floor. For coverage only:

```powershell
npm run test:coverage
```

For extended local validation (grammar check, full upstream scans, `haproxy -c` comparison) when sibling repos are present:

```powershell
npm run test:all
```

Optional upstream-only scripts (require sibling `haproxy_git/`):

```powershell
npm run test:upstream
npm run compare:haproxy:matrix
npm run compare:haproxy:docker:matrix
```

`compare:haproxy:matrix` runs `haproxy -c` parity checks for all supported versions (`2.6`, `2.8`, `3.0`, `3.2`, `3.4`) against matching upstream `tests/conf` directories.
`compare:haproxy:docker:matrix` uses Docker images `haproxy:<version>-trixie` as ground truth and checks both `tests/conf/*.cfg` and `examples/*.cfg` for each version.

For a single version, call the script directly:

```powershell
node scripts/compare-haproxy-c.mjs --version 3.2
```

To run schema pytest plus extension tests from a monorepo layout:

```powershell
.\haproxy-schema\scripts\test-all.ps1
```

### Regenerating schemas

Set `PYTHONPATH` to the **haproxy-schema** repo root, then from `haproxy-vscode/`:

```powershell
$env:PYTHONPATH = (Resolve-Path "..\haproxy-schema").Path
npm run generate:schema
npm run compile
```

`generate:schema` regenerates every supported community version (`2.6`, `2.8`, `3.0`, `3.2`, `3.4`), then the HAPEE schema, language, and grammar files (`haproxy-X.Yr1.*`). Community grammars stay in `haproxy-X.Y.tmLanguage.json`; HAPEE grammars are written to `haproxy-X.Yr1.tmLanguage.json`. You can regenerate one community version with `npm run generate:schema:<version>` or all HAPEE artifacts with `npm run generate:schema:hapee`. HAPEE source downloads are checksum-pinned; an upstream manual change stops generation until it is reviewed and deliberately pinned. To refresh keyword dumps (requires a DEBUG build of the matching HAProxy binary in `haproxy_git/`):

```powershell
npm run generate:dkall:2.6
npm run generate:dkall:2.8
npm run generate:dkall:3.2
```

See [**haproxy-schema** README](https://github.com/Exymat/haproxy-schema) for `dkall` generation, binary installation, pytest, and upstream golden-config validation.

### Packaging

```powershell
npm run package
```

Produces a `.vsix` via `@vscode/vsce` (`vscode:prepublish` compiles TypeScript automatically).

---

## License

[MIT](LICENSE). See [NOTICE](NOTICE) for third-party and data-source attributions.

Bundled files under `schemas/` and `syntaxes/` are generated from HAProxy `configuration.txt` and `haproxy -dKall` output via the companion [**haproxy-schema**](https://github.com/Exymat/haproxy-schema) project (Apache-2.0). Community documentation excerpts in hover and completion payloads are derived from HAProxy's official configuration reference (GPL-2.0-or-later). HAPEE artifacts additionally use the Enterprise configuration manuals published at [haproxy.com](https://www.haproxy.com/documentation/haproxy-configuration-manual/). Keyword-line parsing in haproxy-schema is aligned with [haproxy-dconv](https://github.com/cbonte/haproxy-dconv) (Apache-2.0).
