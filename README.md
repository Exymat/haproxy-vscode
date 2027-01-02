# HAProxy Language Support

[![VS Code Marketplace](https://vsmarketplacebadges.dev/version/Exymat.haproxy-config.svg)](https://marketplace.visualstudio.com/items?itemName=Exymat.haproxy-config)
[![Open VSX](https://img.shields.io/open-vsx/v/Exymat/haproxy-config)](https://open-vsx.org/extension/Exymat/haproxy-config)
[![Open VSX downloads](https://img.shields.io/open-vsx/dt/Exymat/haproxy-config?label=open%20vsx%20downloads)](https://open-vsx.org/extension/Exymat/haproxy-config)
[![CI](https://github.com/Exymat/haproxy-vscode/actions/workflows/test.yml/badge.svg?branch=main)](https://github.com/Exymat/haproxy-vscode/actions/workflows/test.yml)
[![Coverage](https://codecov.io/gh/Exymat/haproxy-vscode/branch/main/graph/badge.svg)](https://codecov.io/gh/Exymat/haproxy-vscode)
[![License](https://img.shields.io/github/license/Exymat/haproxy-vscode)](LICENSE)

**Schema-driven language support for HAProxy configuration files** in Visual Studio Code 1.128 and later, and in compatible editors.

Choose the HAProxy release you deploy to get matching syntax highlighting, completions, signature help, documentation and diagnostics. Navigate between files, rename symbols and format your configuration without leaving the editor.

Hover over `api_pool` in a routing rule to see which servers handle the request, even when the backend lives in another file. Choose **Peek Definition** to edit it in place.

![Hovering over use_backend api_pool previews the backend, its balancing policy and both servers](docs/images/backend-preview.png)

Built-in support covers community LTS **2.6**, **2.8**, **3.0**, **3.2**, and **3.4**, plus HAProxy Enterprise (HAPEE) LTS **2.6r1**, **2.8r1**, **3.0r1**, **3.2r1**, and **3.4r1**.

Need another release? Install [**HAProxy Extra Versions**](https://marketplace.visualstudio.com/items?itemName=Exymat.haproxy-extra-versions). Those versions appear in the same picker and use the features described here. The [Extra Versions README](https://github.com/Exymat/haproxy-extra-versions) lists every pack release.

Update HAProxy Language Support first, then Extra Versions. Both extensions must support version pack API 3 to load the compact artifacts.

---

## Getting started

1. **Install** the extension from the [Marketplace](https://marketplace.visualstudio.com/items?itemName=Exymat.haproxy-config) or [Open VSX](https://open-vsx.org/extension/Exymat/haproxy-config), or load a `.vsix` locally.
2. **Open** a HAProxy config. The language is selected from the file contents. A column-0 `frontend` or `backend` line, or a hyphenated section such as `http-errors`, is enough. `global`, `defaults`, `listen`, `peers`, `userlist`, `resolvers`, `cache`, `mailers`, `program`, and similar short section names count when a later line is a HAProxy directive (`daemon`, `mode http`, `bind`, `peer`, `server` with an address, and similar). A leading byte-order mark, comment lines, and `.if` / `.diag` preambles are ignored. Detection applies to Plain Text and Properties files. Switching a detected file back to Plain Text keeps that choice for the open editor. `#` line comments, bracket matching, and auto-closing pairs are enabled.
3. **Choose your HAProxy version and edition** so completion, hover, diagnostics, and highlighting match your deployment (see [HAProxy version and edition](#haproxy-version-and-edition)).

To force every `.cfg` file to HAProxy, set `"*.cfg": "haproxy"` in `files.associations`. To pin one file or glob to a specific release, use a versioned language ID such as `haproxy-3.4` or `haproxy-3.4r1`. For cross-file navigation and workspace symbol diagnostics, open a **workspace folder** that contains your `.cfg` files.

No extra runtime is required for day-to-day editing. Schemas and grammars ship with the extension. If bundled schema or language data fails to load, the extension shows a one-time error notification.

---

## Features

### Syntax highlighting

Colorization is generated from HAProxy's own keyword inventory (`haproxy -dKall`). Sections, directives, ACLs, sample expressions, and related constructs are scoped consistently across large configs. Semantic highlighting then marks section names, ACLs, servers, `server-template` names, and runtime or environment variables from the symbol index. `use_backend` and `default_backend` targets use a dedicated backend-reference token.

![Syntax highlighting for sections, directives, and expressions](docs/images/syntax-highlight.png)

### Intelligent completion

Suggestions follow where you are in the file:

- **Global and section headers** (`global`, `defaults`, `frontend`, `backend`, `listen`, …), including partial matches on new top-level lines (`fron` → `frontend`)
- **Directives and keywords** valid for the current section
- **`option` / `default-server` values**, HTTP/TCP rule actions and phases, ACL criteria
- **`bind` and `server` parameters**, stick-table keys, filter/trace arguments
- **Sample fetches and converters** inside expressions. Fetch suggestions follow the current rule’s phase when the selected schema provides checkpoint names.
- **Symbol names** at reference positions: backends, defaults profiles, ACLs, servers, filters, cache, resolvers, peers, and userlists
- **Predefined ACLs** such as `HTTP_1.0`, `TRUE`, and `WAIT_END` in `if` / `unless` conditions
- **Runtime variables** — names previously set with `set-var` / `set-var-fmt` (and standard scopes `proc.`, `sess.`, `txn.`, `req.`, `res.`, `check.`) inside `set-var(`, `unset-var(`, `var(`, and `%[var(`
- **File paths** for path-typed arguments such as `errorfile`, `lua-load`, and `bind … crt`
- **Log-format aliases and flags** inside format strings (see **Log-format support** below)
- **Enum argument values** where the schema defines allowed choices (for example `mode tcp|http`)

Completion reloads immediately when you change the configured HAProxy version or edition.

![Typing timeout in defaults lists matching directives and shows the timeout check signature](docs/images/completion-directives.png)

<details>
<summary>Completing a section header</summary>

![Partial section header completion while typing](docs/images/partial-section-completion.png)

</details>

### Signature help

While you type arguments, signature help shows the schema signature for the current directive, option, action, or sample fetch. Optional slots are labeled, and the matching signature is selected when a keyword has more than one form.

For actions with structured signatures, completion suggests header names after `http-request set-header` and sample fetches after `http-request set-var(txn.id)`. The editor checks for missing or extra arguments and respects the selected release's numeric limits. In `http-request set-header X-Flag if`, the word `if` supplies the header value. A condition can follow that value.

![After server api1, signature help highlights the address argument and shows optional port and parameters](docs/images/signature-help.png)

### Inline documentation

Hover any supported keyword to read summaries sourced from HAProxy's official `configuration.txt`. Many entries include a **link to the upstream HAProxy documentation** for the full reference. Conditional block directives (`.if`, `.elif`, `.else`, `.endif`) and status directives (`.diag`, `.notice`, `.warning`, `.alert`) are documented as well, and hovers distinguish section scope such as **Valid in sections: defaults, frontend, listen, backend** from mode scope such as **Valid in modes: tcp, http, log** when available.

- **`bind` / `server` line options** — nested sub-options (for example `source … interface`), manual ASCII tables rendered as markdown
- **Rule actions** — parenthesized actions (`set-var(...)`) and sample fetches (`req.hdr(...)`) show distinct documentation
- **Examples** from the manual where available
- **Symbol references** — hover a backend name, ACL, server, defaults profile, runtime variable (`var(txn.foo)` / `%[var(txn.foo)]`), or other indexed reference to preview the defining line or full section body in a code block, with a **Peek Definition** link
- **Inherited settings** — hover a proxy section header to see inherited `mode` and applicable timeout values, with links to their declarations. The hover follows `defaults` chains across indexed workspace files and omits settings overridden in the hovered section. When a proxy lacks preceding local defaults and omits `from`, the hover uses the last defaults section from a single candidate file. Multiple candidate files leave the implicit parent unresolved because the workspace index has no HAProxy load order.

![Hovering over default-server shows a signature, an example, valid sections and a link to the HAProxy manual](docs/images/hover-documentation.png)

<details>
<summary>Documentation for bind and server options</summary>

![The ssl-min-ver option on a bind line lists supported TLS versions](docs/images/bind-server-hover-1.png)

![The fall option on a server line explains how many consecutive health checks must fail](docs/images/bind-server-hover-2.png)

</details>

### Log-format support

Format strings in directives such as `log-format`, `error-log-format`, `unique-id-format`, `set-var-fmt`, and `log-format-sd` get dedicated language support:

- **Completion** of log-format aliases and `{+flag}` modifiers inside format strings
- **Hover** on aliases and flags (including combined modifiers like `{+Q+E}`)
- **Diagnostics** for unknown aliases or flags

![Log-format alias hover for %t with upstream doc link](docs/images/log-format-2.png)

<details>
<summary>Quoting flags and sample fetches inside format strings</summary>

![The +Q flag quotes a string](docs/images/log-format1.png)

![Hovering over uuid inside set-var-fmt shows the available UUID versions](docs/images/log-format-3.png)

</details>

### Version and edition hints

Hover and completion details show known release dates, experimental flags and replacements for the selected profile. Deprecated suggestions appear struck through. When the evidence comes from comparing generated profiles, the editor labels it **First seen**. Enterprise hints apply to the selected release.

For example, `bind-process` produces a deprecation warning in HAProxy 2.6 and a removal error from 2.7 onward. A quick fix can change `clitimeout 5s` to `timeout client 5s` while keeping the value and comments. Changes that need a decision, such as migrating `reqrep`, get guidance without an automatic rewrite.

For comma-separated values such as `init-addr libc,none` or `resolve-opts allow-dup-ip,ignore-weight`, completion suggests remaining choices after a comma. The selected profile also controls named TLS verification errors and the numeric range and aliases for `bind ... shards`. Shard limits assume the default 64-bit threaded build.

### Real-time diagnostics

Catch common mistakes while you type:

| Category     | Examples                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| ------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Keywords     | Unknown directive, keyword used in the wrong section, **deprecated** keyword, removed keyword, experimental keyword that needs an `expose-*` flag in `global`                                                                                                                                                                                                                                                                                |
| Structure    | Nested `option` / parameter misuse; keywords marked `(!)` in anonymous `defaults`; modifier-prefixed directives/actions                                                                                                                                                                                                                                                                                                                      |
| Arguments    | Missing or extra arguments, empty arguments, unknown option or enum values                                                                                                                                                                                                                                                                                                                                                                   |
| Expressions  | Invalid sample fetch / converter references, ACL-only criteria misuse. Unknown fetches and converters become hints when the file loads Lua                                                                                                                                                                                                                                                                                                   |
| Delimiters   | Unclosed or mismatched `()`, `[]`, `{}`, quotes on a line (for example `%[req.hdr(host)`)                                                                                                                                                                                                                                                                                                                                                    |
| Addresses    | Invalid bind/server/source/usesrc forms, MPTCP and address-prefix rules                                                                                                                                                                                                                                                                                                                                                                      |
| Log format   | Unknown alias or flag inside format strings                                                                                                                                                                                                                                                                                                                                                                                                  |
| Context      | Mode-aware `wrong-context` checks for directives/options that only apply to specific modes                                                                                                                                                                                                                                                                                                                                                   |
| Rules        | Unknown or **deprecated** `http-request` / `tcp-request` action, unknown `use-service` target, **unreachable** rules after an always-matching stop, **misplaced** rules that still run before an earlier line                                                                                                                                                                                                                                |
| Symbols      | Missing ACL, backend, cache, userlist, resolvers, peers, defaults profile, or runtime variable (`missing-reference`); duplicate named section across workspace files (`duplicate-section`); a frontend, backend, named defaults, or `log-forward` sharing a name from HAProxy 3.1 (`proxy-name-collision`, warning through 3.2, error from 3.3); duplicate `server` or `server-template` names in one backend or listen (`duplicate-server`) |
| Entry points | Frontend or listen without `bind` / `bind-process` and no inherited bind in the same file (`no-bind-entry-point`)                                                                                                                                                                                                                                                                                                                            |
| Completeness | Missing timeouts (`missing-timeout`), mixed defaults references (`mixed-defaults-use`), unused checks (`unused-http-check`, `unused-tcp-check`), missing nameservers (`resolvers-no-nameserver`), ignored formats (`log-format-no-log`), incomplete peers (`incomplete-peers`), and the HTTP request timeout hint (`missing-http-request-timeout`)                                                                                           |

On a `cookie`, `server` or `server-template` line, completions hide conflicting options and hovers explain the rules for the selected release. For example, `cookie SID preserve` offers Quick Fixes to add `insert` or `indirect`. On a server line, `check` conflicts with `track` unless a later `no-check` disables checks. Diagnostics also check inherited `default-server` settings, including overrides declared before each server.

For `http-check` and `tcp-check` rules the editor follows the selected check protocol through defaults and local `option` declarations. An unused rule can offer a local Quick Fix when no protocol is selected. If a different protocol is already selected or both rule families are present, review the check configuration before changing it. Disabled proxies still report invalid modifiers and server conflicts.

Hover over a backend or listen section header to see its final check settings and follow links to their declarations. Server completions use the settings in effect at the cursor. If inherited `check` conflicts with `track`, a Quick Fix can add `no-check` to that server or template without changing sibling servers.

An active `agent-check` requires a nonzero `agent-port` or, when that option is absent, a nonzero check `port`. These options can come from `default-server`. The service address port alone does not satisfy the requirement.

Diagnostics are schema-based. They help you write valid-looking config faster. Validate with `haproxy -c` (or `hapee-lb -c`) on your real binary before deploying. Context checks use the effective runtime mode inferred from your section and config flow, including `.if 1` / `.if 0` branches.

The two line limits default to **25,000 lines** and work independently. At 25,001 lines the corresponding feature switches to reduced analysis. Explicit settings still take precedence. Click a status bar warning to open the corresponding setting or the workspace index status.

- **HAProxy diagnostics capped** means the editor checks quotes and delimiters on visible lines as you edit or scroll. These checks do not evaluate conditional branches. They cover up to 200 lines, 65,536 characters and 100 findings per refresh, skipping lines longer than 8,192 characters. Full diagnostics and signature help resume when the file fits again.
- **HAProxy symbols capped** keeps outline and folding available. Completion and keyword hover check nearby lines first. For more distant sections, they use the same header index as outline and folding. The first lookup can scan the file. Subsequent lookups use binary search, and single edits update the affected headers. Section inference stops at conditional boundaries. Cursor lines longer than 8,192 characters are skipped. Suggestions that require an unknown section or a symbol index are omitted.

Full analysis reuses unchanged line diagnostics, symbol positions and local section settings after insertions and deletions. It resolves defaults again in file order. For documents of at least 1,000 lines, scheduled diagnostics and disk indexing yield between batches. The time available per batch adapts to concurrent work. Editing again cancels outdated runs. Initial parsing and some whole-document checks can still pause the extension host.

Suppress a specific same-line diagnostic with `# haproxy: ignore=<code>`, for example `# haproxy: ignore=unknown-action` or `# haproxy: ignore=unknown-action,unknown-keyword`. This is useful for third-party or runtime module keywords that the selected community or HAPEE schema does not include. Diagnostics offer a Quick Fix to add or extend the ignore comment automatically.

Quick Fixes are offered where the edit is mechanical: replace an unknown name with a close match, rewrite a removed keyword to the replacement named by the diagnostic, close an unclosed delimiter, insert or rewrite `mode http`, insert an `expose-*` flag, remove an empty argument or an unused `expose-experimental-directives`, stub a missing backend or ACL, rename a duplicate server or a colliding proxy name, delete an unused ACL, move or delete an unreachable rule, reorder a misplaced rule, insert missing timeouts or check options, add `from` for mixed defaults use, and insert `log global` when a log format has no target. Version-specific fixes follow the selected HAProxy schema.

**Completeness warnings** account for `defaults` and `from` inheritance. The extension checks `timeout client` on enabled frontends and listens, and `timeout connect` and `timeout server` on enabled backends and listens with servers. In TCP mode, `timeout tunnel` can satisfy the server timeout check. Quick Fixes replace zero values in place and preserve nonzero timeouts. The check skips unresolved defaults chains.

An HTTP frontend or listen with a local `mode http` gets an information hint when its required timeouts are set and `timeout http-request` is missing or zero. Resolvers can supply nameservers through `nameserver` or `parse-resolv-conf`. Both local and inherited log formats are checked for a log target.

**Missing-reference warnings** (on by default via `haproxy.diagnostics.missingReferences`) flag named references with no matching definition — ACLs, backends, cache, userlist, resolvers, peers, named defaults profiles, and runtime variables (`var(...)` / `unset-var(...)`). Predefined ACLs such as `HTTP_1.0` resolve without a local `acl` line. When the workspace symbol graph is active, definitions in other indexed `.cfg` files satisfy the reference. Environment variables are never flagged; an external `$VAR` name without a `setenv` in the graph simply has no jump target.

**Unused symbol hints** (on by default via `haproxy.diagnostics.unusedSymbols`) fade unused ACL lines, unused `set-var` / `set-var-fmt` lines, and unreferenced named sections such as backends, defaults profiles, cache, userlist, resolvers, peers, and other schema-indexed sections. Server lines stay unflagged, because `use-server` is optional and pool members are valid without it. Frontends and listens without a `bind` or `bind-process` directive (including inherited defaults in the same file) are reported as **warnings** because they cannot accept connections. When the workspace symbol graph is active, a backend referenced from another file is not reported as unused.

![A warning explains why the unconditional use_backend shop prevents traffic from reaching api_pool](docs/images/unreachable-rule.png)

<details>
<summary>Section errors, missing delimiters and unused symbols</summary>

![The daemon directive is marked as invalid in frontend and the hover identifies global as the allowed section](docs/images/diagnostics-wrong-section.png)

![The opening bracket in a sample expression is underlined with a missing closing bracket error and a Quick Fix link](docs/images/delimiter-diagnostic.png)

![Unused ACL and unreferenced backend section hints](docs/images/unused-symbols.png)

</details>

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

### Outline, folding, and highlights

Navigate large configs with built-in structure support:

- **Outline** — lists every top-level section (`frontend www`, `backend api`, …) so you can jump quickly.
- **Folding** — collapse a section's body while keeping its header visible.
- **Document highlights** — the current ACL, backend, server, or other indexed name is highlighted at its definition and uses in the file.
- **Go to Symbol in Workspace** — search named HAProxy symbols across the workspace graph.

![Outline view and section folding](docs/images/outline-folding.gif)

### Workspace symbol graph

Split HAProxy layouts — separate files for frontends, backends, ACLs, or shared defaults — are indexed into a **workspace symbol graph** (on by default via `haproxy.workspaceSymbols.enabled`):

- **Discovery** — matches workspace files using `haproxy.workspaceSymbols.include` (default `**/*.cfg`), excluding common build and vendor paths. Non-HAProxy `.cfg` files matched by the glob are skipped. In a multi-root workspace, each VS Code folder is a separate graph with its own file, line, and byte limits
- **Cross-file Go to Definition and Find References** — jump from `use_backend api` in one file to `backend api` in another, or from `$FOO` to `setenv FOO`; reference lists include usages across indexed files
- **Cross-file symbol diagnostics** — missing-reference and unused-section checks consult workspace definitions, so a backend, named section, or `setenv` used only from another file is not flagged
- **Duplicate section warnings** — warns when the same named frontend, backend, listen, defaults profile, cache, userlist, resolvers, or peers block is defined in more than one indexed file
- **HAProxy index incomplete** means some eligible files were skipped. Navigation can still find indexed symbols. **HAProxy index capped** means a folder exceeded its total line, byte or file budget, so navigation uses the current file. Both warnings disable rename for included files and suppress missing-reference and unused-symbol diagnostics. Use **HAProxy: Show Workspace Index Status** to see the reason. Save after reducing a folder that exceeded its total budget to retry indexing.

The graph rebuilds after workspace file changes (debounced via `haproxy.workspaceSymbols.debounceMs`). Use `haproxy.workspaceSymbols.roots` to narrow discovery **inside** a workspace folder to known config trees (for example `haproxy.d` or `etc/haproxy`). It does not create a separate graph per subdirectory; put independent configs in separate VS Code workspace folders. Narrow `include` when unrelated `.cfg` files share names and would collide on cross-file rename.

Run **HAProxy: Show Workspace Index Status** to see the active folder, indexed file count, include/exclude/roots filters, and any fallback reason.

For extensionless fragments, add a matching glob to `haproxy.workspaceSymbols.include`. For example, `["**/*.cfg", "**/haproxy.d/**/*"]` also discovers files such as `haproxy.d/default` and `haproxy.d/backends/api`.

### Go to definition, find references, and rename

Jump across related config with standard editor navigation (**Go to Definition**, **Go to References**, **Rename Symbol**, peek view):

- **Frontends / backends / listen** — `use_backend`, `default_backend`, and section headers link to the matching proxy section; **Go to Definition** on a section highlights the full section body, not just the header line
- **ACLs** — definitions and uses in `if` / `unless` conditions within the same section (including negated forms like `!is_api`), chained implicit-AND references (`if is_static !is_image`), inline `{ … }` conditions, and compound `&&` / `||` expressions
- **Servers** — `server` lines and `use-server` references inside a backend or listen
- **Sample arguments** — `srv_is_up(api/green)` links `api` to its backend or listen and `green` to that section’s server. In `src,table_gpc(0,cluster/hits)`, `cluster` and `hits` link separately to the peers section and its table. An unqualified table name links to the proxy of that name.
- **Defaults profiles** — `defaults … from <profile>` links to the named profile
- **Filters, cache, userlist, resolvers, peers** — section and statement definitions indexed from the schema, including `filter-config` instance IDs
- **Environment variables** — `setenv` / `presetenv` definitions and references from `unsetenv` / `resetenv`, double-quoted `$VAR` / `${VAR}` / `${VAR-default}` / `${VAR-sub}`, and `env(VAR)` sample fetches. With the workspace graph active, Go to Definition, Find References, and Rename follow those names across indexed `.cfg` files
- **Runtime variables** — `set-var` / `set-var-fmt` definitions and `var(...)` / `%[var(...)]` / `unset-var(...)` references (file-wide and across the workspace graph). Hover on the name peeks the defining `set-var` line; hover on `set-var` / `var` still shows action and fetch docs
- **Rename Symbol** (F2) — with the workspace graph active, rename updates matching definitions and references across indexed `.cfg` files for backends, ACLs, defaults profiles, servers, filters, environment variables, runtime variables, and related named sections. Invalid names and same-scope collisions (including an existing name in another indexed file) are rejected. While the owning folder graph is building, rename asks you to retry instead of applying a partial edit

The `sample-fetch-context` warning points to a fetch or named ACL used in a rule where the fetch is unavailable. For example, `status` can read an HTTP response code in `http-response`, but has no response to read in `http-request`. The check is skipped when checkpoint names are unavailable.

Reference resolution is **schema-driven** via reference patterns in the bundled language data. With the workspace graph active, definitions, references, and rename can span multiple `.cfg` files. Narrow scope with `haproxy.workspaceSymbols.include` or disable workspace symbols when independent configs share names. Duplicate section names across unrelated files can make cross-file rename affect more than you intend. Disabling workspace symbols keeps rename local to the current file. When indexing is enabled, rename waits for a complete graph for included files.

![Find All References shows the api_pool definition in backends.cfg and the routing rule in navigation.cfg](docs/images/febe-findreferences.png)

<details>
<summary>Finding every use of a frontend ACL</summary>

![The is_api ACL is highlighted in its definition, a header rule and a routing rule](docs/images/acl-findreferences.png)

</details>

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

Other releases, including 2.4, 3.5, and 3.6-dev, come from [HAProxy Extra Versions](https://marketplace.visualstudio.com/items?itemName=Exymat.haproxy-extra-versions). See the [Extra Versions README](https://github.com/Exymat/haproxy-extra-versions) for the full pack table.

HAPEE (HAProxy Enterprise) is a separate edition of the matching LTS: pick **3.4 HAPEE** (or 2.6 / 2.8 / 3.0 / 3.2 HAPEE) in the version picker, or set `haproxy.edition` to `hapee`. That loads the `haproxy-X.Yr1` schema, language data, and TextMate grammar, including core Enterprise syntax and release-gated modules (WAF, response-body injection, UDP, SAML, Captcha, Bot Management, OIDC, RHI, OpenTelemetry, 51Degrees update, and certificate-store updates). If HAPEE artifacts are unavailable for the selected release, the editor uses the community schema and the status bar shows **HAProxy 3.2 Community**.

**Ways to change version and edition:**

- **Status bar** — click the HAProxy version with the stacked squares icon while a HAProxy file is active.
- **Command Palette** — run **HAProxy: Select HAProxy Version and Edition**.
- **Settings** — set **HAProxy: Version** (`haproxy.version`) and **HAProxy: Edition** (`haproxy.edition`). Both settings can be set per folder or per file.
- **File associations** — map a glob to a versioned language ID, for example `"**/prod/*.cfg": "haproxy-3.4"` or `"**/hapee/*.cfg": "haproxy-3.2r1"`. The most specific matching pattern wins. An association pins that file: the picker asks you to edit the association instead of changing the workspace default.

If `haproxy.version` names a release that no installed extension provides, the status bar reports the missing version and the editor falls back to **3.2**. Completion, diagnostics, hover, and highlighting update as soon as the setting or association changes. Syntax highlighting switches the active TextMate grammar (`haproxy-3.2` vs `haproxy-3.2r1`) without reloading the window.

![The HAProxy 3.2 status bar button and its tooltip](docs/images/status-bar.png)

![Quick-pick to select the HAProxy release and edition](docs/images/version-select.png)

---

## Settings

| Setting                                         | Default         | Description                                                                                                                                                                                                                                                                                                                                                                       |
| ----------------------------------------------- | --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `haproxy.version`                               | `3.2`           | HAProxy release used for completion, diagnostics, hover, and syntax highlighting. Built in: `2.6`, `2.8`, `3.0`, `3.2`, `3.4`. Extra Versions adds other releases such as `3.5` or `3.6-dev`. A release that is not installed falls back to `3.2`. Pair with `haproxy.edition` for HAPEE. A versioned `files.associations` language ID overrides this setting for matching files. |
| `haproxy.edition`                               | `community`     | `community` or `hapee`. HAPEE loads Enterprise schema, language, and grammar files (`haproxy-X.Yr1`). If HAPEE is unavailable for the selected release, the editor uses community artifacts.                                                                                                                                                                                      |
| `haproxy.diagnostics.enabled`                   | `true`          | Turn off if opening very large `.cfg` files feels slow                                                                                                                                                                                                                                                                                                                            |
| `haproxy.diagnostics.debounceMs`                | `500`           | Delay after edits before recomputing diagnostics (100-5000 ms)                                                                                                                                                                                                                                                                                                                    |
| `haproxy.diagnostics.maxLines`                  | `25000`         | Above this line count, only visible quotes and delimiters are checked. Full diagnostics and signature help resume at or below the limit.                                                                                                                                                                                                                                          |
| `haproxy.symbols.maxLines`                      | `25000`         | Above this line count, outline, folding, local completion and keyword hover remain available. Symbol navigation, rename, document highlights and semantic highlighting require the full index.                                                                                                                                                                                    |
| `haproxy.diagnostics.deprecatedWarnings`        | `true`          | Warn on directives and rule actions marked `(deprecated)` in the official docs. Warnings are suppressed when `global` contains `expose-deprecated-directives`.                                                                                                                                                                                                                    |
| `haproxy.diagnostics.unusedSymbols`             | `true`          | Hint and fade unused ACL lines, unused `set-var` / `set-var-fmt` lines, and unreferenced section blocks. Also enables the `no-bind-entry-point` warning. When the workspace graph is active, references in other indexed files count. Turn off if you prefer a cleaner Problems panel.                                                                                            |
| `haproxy.diagnostics.missingReferences`         | `true`          | Warn when a named reference (ACL, backend, cache, userlist, resolvers, peers, defaults profile, runtime variable) has no definition in the current file or workspace graph.                                                                                                                                                                                                       |
| `haproxy.workspaceSymbols.enabled`              | `true`          | Build a workspace-level symbol graph for cross-file navigation and symbol diagnostics across split `.cfg` layouts.                                                                                                                                                                                                                                                                |
| `haproxy.workspaceSymbols.include`              | `["**/*.cfg"]`  | Glob patterns for files included in the workspace symbol graph. Non-HAProxy `.cfg` files matched by the glob are skipped. For monorepos, prefer a narrower pattern such as `**/haproxy/**/*.cfg`.                                                                                                                                                                                 |
| `haproxy.workspaceSymbols.exclude`              | see description | Glob patterns excluded from workspace indexing (default: `.git`, `node_modules`, `dist`, `out`, `vendor`).                                                                                                                                                                                                                                                                        |
| `haproxy.workspaceSymbols.roots`                | `[]`            | Optional subdirectory prefixes inside each VS Code workspace folder (for example `haproxy.d`). Empty means the whole folder. Multi-root folders already get separate graphs.                                                                                                                                                                                                      |
| `haproxy.workspaceSymbols.maxFiles`             | `500`           | Maximum indexed files per VS Code workspace folder. Set to `0` for unlimited. Exceeding a folder limit disables cross-file navigation, rename, missing-reference and unused-symbol checks.                                                                                                                                                                                        |
| `haproxy.workspaceSymbols.maxTotalLines`        | `200000`        | Maximum total indexed lines per VS Code workspace folder; `0` means unlimited.                                                                                                                                                                                                                                                                                                    |
| `haproxy.workspaceSymbols.maxFileBytes`         | `2097152`       | Maximum bytes per indexed HAProxy file (2 MiB); `0` means unlimited. Larger files are skipped.                                                                                                                                                                                                                                                                                    |
| `haproxy.workspaceSymbols.maxTotalBytes`        | `52428800`      | Maximum total indexed bytes per workspace folder (50 MiB); `0` means unlimited.                                                                                                                                                                                                                                                                                                   |
| `haproxy.workspaceSymbols.maxLineBytes`         | `65536`         | Maximum encoded bytes per line in an indexed file; `0` means unlimited. Files with longer lines are skipped.                                                                                                                                                                                                                                                                      |
| `haproxy.workspaceSymbols.debounceMs`           | `750`           | Delay after workspace file changes before rebuilding the symbol graph (100-10000 ms).                                                                                                                                                                                                                                                                                             |
| `haproxy.format.enabled`                        | `true`          | Enable **Format Document** for HAProxy configs                                                                                                                                                                                                                                                                                                                                    |
| `haproxy.format.indent`                         | `spaces-4`      | Indentation inside sections: `spaces-4`, `spaces-2`, or `tab`                                                                                                                                                                                                                                                                                                                     |
| `haproxy.format.insertBlankLineBetweenSections` | `true`          | Insert a blank line before each new section header when formatting                                                                                                                                                                                                                                                                                                                |
| `haproxy.format.lineEnding`                     | `lf`            | Line endings on format: `lf` (Unix, default), `crlf` (Windows), or `preserve` (leave unchanged)                                                                                                                                                                                                                                                                                   |

The extension also raises `editor.maxTokenizationLineLength` for HAProxy files so long `server` / `bind` lines tokenize correctly, and it defaults HAProxy files to LF line endings.

Pre-0.12 settings `haproxy.format.indentStyle` and `haproxy.format.indentSize` are still honored as a fallback when `haproxy.format.indent` is unset.

<details>
<summary>Finding formatting settings in VS Code</summary>

Search Settings for `@ext:Exymat.haproxy-config format` to adjust indentation, blank lines and line endings.

![The Settings editor filtered to the four HAProxy formatting options](docs/images/settings.png)

</details>

---

## Commands

| Command                                         | Description                                                                                         |
| ----------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| **HAProxy: Select HAProxy Version and Edition** | Quick-pick among built-in community and HAPEE releases, plus any versions added by Extra Versions   |
| **HAProxy: Open Workspace Symbol Settings**     | Opens workspace symbol graph settings (`include`, `roots`, caps, debounce)                          |
| **HAProxy: Show Workspace Index Status**        | Shows the active folder, indexed file count, include/exclude/roots filters, and any fallback reason |

---

## How it works

Language data is built offline from upstream sources:

1. **`configuration.txt`** — descriptions and documentation structure per community HAProxy release.
2. **`haproxy -dKall`** — the complete keyword list emitted by the matching OSS binary.
3. **HAPEE configuration manuals** — Enterprise HTML for 2.6r1–3.4r1, merged on top of the OSS base.
4. **HAPEE module overlay** — hardcoded optional-module syntax that the core manuals omit. HAPEE generation uses the matching OSS `-dKall` dump.

Those inputs are merged into JSON schemas, completion/hover payloads, and TextMate grammars (see the companion [**haproxy-schema**](https://github.com/Exymat/haproxy-schema) repository). The VS Code extension loads the bundled artifacts for the version and edition you select. Extra Versions ships its own artifacts and registers them with this extension. No Python or local HAProxy install is needed to **use** the extension.

---

## Limits

- Diagnostics are schema-based. They catch unknown keywords, broken references, and many structural mistakes. They do not replace `haproxy -c` or `hapee-lb -c`.
- The workspace symbol graph indexes files from VS Code globs. It does not follow HAProxy `-f` load order or `include` directives, and it does not see runtime-only references such as names set or read from Lua.
- HAPEE schemas are built from the Enterprise **core configuration manual** plus a hardcoded **module overlay**. There is no HAPEE `hapee-lb -dKall` dump, and optional module manuals are not fully ingested. Keywords that exist only on a module reference page can still be missing until the overlay is updated.
- Schemas for **2.6** and **2.8** are generated from the legacy `configuration.txt` layout (actions listed under each ruleset in §4.2 rather than §4.3/§4.4). Completion, diagnostics, and hover still reflect keywords available in that release.

The workspace graph compared with a HAProxy process:

|                      | Workspace graph                             | HAProxy process                                   |
| -------------------- | ------------------------------------------- | ------------------------------------------------- |
| File discovery       | VS Code globs under workspace folders       | Explicit `-f` paths and directories               |
| Load order           | All matching files indexed together         | Order of `-f` arguments matters                   |
| `include` directives | Not followed                                | HAPEE / some layouts follow includes              |
| Fragment files       | Need section headers in each indexed `.cfg` | Can be spliced after a file that opened a section |

---

## Report issues

Found a false positive, missing completion, or wrong hover text? Open an issue on [GitHub](https://github.com/Exymat/haproxy-vscode/issues).

**Required information** — issues without these details are hard to reproduce and may be closed:

1. **Offending config** — paste the exact line(s) or a minimal snippet that triggers the problem (redact secrets; keep structure intact).
2. **Error or unexpected behavior** — copy the full diagnostic message from the Problems panel, or describe what you expected vs. what happened (for example no squiggle, wrong completion list).

**Helpful context** (include when relevant):

- **HAProxy: Version** (`haproxy.version`) and **HAProxy: Edition** (`haproxy.edition`) — for example `3.2` community or `3.2` HAPEE
- Extension version and editor (VS Code version)
- Whether `haproxy -c` accepts or rejects the same config on your binary

---

## Contributing

The extension repo is **self-contained for CI**: unit and integration tests use bundled schemas under `schemas/` and config snippets under `test/fixtures/`. No sibling checkout is required to run `npm test` or `npm run test:coverage`. Local development needs Node.js 24 or later.

Schema generation and upstream config corpus validation live in the companion [**haproxy-schema**](https://github.com/Exymat/haproxy-schema) repository. Optional monorepo checkouts are only for regeneration and extended local validation:

```
parent/
  haproxy-vscode/           # this extension (CI runs here)
  haproxy-schema/           # schema & grammar generator
  haproxy-extra-versions/   # optional: extra-release pack
  haproxy_git/              # optional: upstream HAProxy trees for regeneration & test:upstream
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

`compile` cleans `out/` and bundles the extension with esbuild. Use `npm run watch` while editing. HAProxy version-specific schema and language data load at extension startup from `haproxy.version` (default `3.2`) and `haproxy.edition` (default `community`). Grammar switching is handled by the extension when the version or edition changes.

Use **Run HAProxy Extension** in the Run and Debug view after compiling.

Lint, format, and typecheck (enforced in CI):

```powershell
npm run lint
npm run format:check
npm run format    # auto-fix formatting
npm run typecheck
```

```powershell
npm test
```

Runs Vitest unit tests and VS Code Extension Development Host integration tests. Tests load bundled schemas and fixtures from `test/fixtures/` (including curated upstream snippets in `test/fixtures/golden/`). See [test/README.md](test/README.md) for unit layout, integration shards, and benchmark commands.

```powershell
npm run test:unit
npm run test:coverage    # unit tests with coverage
npm run test:integration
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

`compare:haproxy:matrix` compares the five core Community profiles with `haproxy -c` on upstream `tests/conf` and `examples`. Local runs check the major and minor version and smoke-test each candidate. They try `haproxy_git/haproxy-<version>/haproxy`, `haproxy-schema/haproxy_schema/bin/haproxy-<version>`, then the system binary. Set `HAPROXY_CMD` to require a specific matching local command. With no override, Docker is the fallback. `compare:haproxy:docker:matrix` selects Docker directly.

The comparison checks the first HAProxy error against editor errors and checks comparable editor errors and warnings separately. Section warnings can match by name when HAProxy omits line numbers. When a fatal error blocks later checks, the script can retry up to eight times on temporary copies with rejected lines blanked. JSON reports record the original result, the runtime, and which lines each retry omitted and confirmed. Sample-expression cases and failures involving external resources have separate exceptions in the script.

For a single version, call the script directly:

```powershell
node scripts/compare-haproxy-c.mjs --version 3.2
```

To run schema pytest plus extension tests from a monorepo layout:

```powershell
.\haproxy-schema\scripts\test-all.ps1
```

### README screenshots

Run these commands from the extension repo in a graphical desktop session. Playwright launches a pinned VS Code build through `@vscode/test-electron`, which downloads it on the first run. The script uses temporary profiles and copies of [the example configs](docs/fixtures). The completion and signature examples run separately with diagnostics disabled so incomplete words stay clear while typing. Leave the VS Code windows alone until the command finishes.

```powershell
npm run screenshots -- --preview
npm run screenshots -- --only backend-preview,signature-help
npm run screenshots
```

Open `.vscode-test/screenshots/index.html` after a preview. Check that the relevant line and the entire popup are legible at README width, and watch both GIFs loop. Fonts and shortcut labels can vary by platform. The published examples were captured on Windows with Consolas.

Use the image filename without its extension for `--only`. Combine it with `--preview` to review a subset. Without `--preview`, the script updates `docs/images` only after all requested scenes succeed. To add an example, register its fixture, interaction and expected UI in [scripts/screenshots.mjs](scripts/screenshots.mjs).

### Regenerating schemas

Set `PYTHONPATH` to the **haproxy-schema** repo root for community generation, then from `haproxy-vscode/`:

```powershell
$env:PYTHONPATH = (Resolve-Path "..\haproxy-schema").Path
npm run generate:schema
npm run compile
```

`generate:schema` writes TypeScript schema types, regenerates every supported community version (`2.6`, `2.8`, `3.0`, `3.2`, `3.4`), then builds the HAPEE schema, language, and grammar files (`haproxy-X.Yr1.*`) through the locked `uv` environment in `haproxy-schema`. Community grammars stay in `haproxy-X.Y.tmLanguage.json`; HAPEE grammars are written to `haproxy-X.Yr1.tmLanguage.json`. You can regenerate one community version with `npm run generate:schema:<version>` or all HAPEE artifacts with `npm run generate:schema:hapee`. HAPEE source downloads are checksum-pinned; an upstream manual change stops generation until it is reviewed and deliberately pinned. To refresh keyword dumps (requires a DEBUG build of the matching HAProxy binary in `haproxy_git/`):

```powershell
npm run generate:dkall:2.6
npm run generate:dkall:2.8
npm run generate:dkall:3.0
npm run generate:dkall:3.2
npm run generate:dkall:3.4
```

See the [**haproxy-schema** README](https://github.com/Exymat/haproxy-schema) for `dkall` generation, binary installation, pytest, and upstream golden-config validation.

### Performance

The 24,000-line fixture exercises full diagnostics after inserting and removing a line at the top. Separate benchmarks use an explicit 8,000-line symbol limit to measure local completion and hover, including a distant section header. Visible diagnostics are timed independently. The workspace benchmark updates one file among 500 files totaling 200,000 lines and checks that the update avoids another folder scan.

- **Startup** measures parallel schema and language-data loading for every shipped HAProxy Community and Enterprise version. Cold runs clear the extension caches between samples. A warm run uses the cached default bundle.
- **Editing** compares the same alternating edits with and without parse and diagnostics caches. The suite also measures rule-flow checks, formatting, symbol indexing, and workspace updates.
- **Editor providers** measure single requests, including completion and hover on fresh and cached documents, signature help, navigation, folding, semantic tokens, and rename.
- **Highlighting** measures a full pass with the shipped TextMate grammar. The grammar loads before timing, and each line receives the previous line's state. VS Code typically retokenizes only the affected lines during editing.

Run `npm run bench:artifacts` to compare readable JSON, compact JSON, and the API 3 files with parallel or deferred documentation reads. To cover both extensions, run `npm run bench:artifacts -- . ../haproxy-extra-versions`. Each mode uses a fresh parse and a warm filesystem. The benchmark rotates the order across eight measured rounds, checks the expanded data and diagnostics, and reports time through the first diagnostics pass. Deferred loading measures schema readiness separately because experimental and deprecation checks need documentation. These timings exclude VS Code startup.

Run `npm run bench:ci` to verify fixtures, measure the suite, and check p99.5 latency against [the per-workload limits](test/bench/thresholds.json). Run `npm run bench:integration` for [VS Code host budgets](test/bench/perf-integration-thresholds.json) covering activation through first completion, hover, and opening a large file through publication of diagnostics.

CI latency checks run from the [Benchmarks](https://github.com/Exymat/haproxy-vscode/actions/workflows/benchmarks.yml) workflow on a weekly schedule and on manual dispatch. The Test workflow verifies generated fixtures and threshold files. Threshold calibration is documented in [test/README.md](test/README.md).

### Packaging

```powershell
npm run package
```

Produces a `.vsix` via `@vscode/vsce`. `vscode:prepublish` compiles the extension and verifies packaged assets.

---

## License

[MIT](LICENSE). See [NOTICE](NOTICE) for third-party and data-source attributions.

Bundled files under `schemas/` and `syntaxes/` are generated from HAProxy `configuration.txt` and `haproxy -dKall` output via the companion [**haproxy-schema**](https://github.com/Exymat/haproxy-schema) project (Apache-2.0). Community documentation excerpts in hover and completion payloads are derived from HAProxy's official configuration reference (GPL-2.0-or-later). HAPEE artifacts additionally use the Enterprise configuration manuals published at [haproxy.com](https://www.haproxy.com/documentation/haproxy-configuration-manual/). Keyword-line parsing in haproxy-schema is aligned with [haproxy-dconv](https://github.com/cbonte/haproxy-dconv) (Apache-2.0).
