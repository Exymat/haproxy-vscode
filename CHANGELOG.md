# Changelog

All notable user-facing changes to **HAProxy Language Support**.

## 0.27.9

- **HTTP and TCP rule actions** — completion, hover, signature help, and diagnostics follow the selected release’s action grammar. `http-request redirect` offers valid destinations and codes such as `301` and `308`, and reports `code 306`. `http-response redirect` does not offer `scheme`. `http-request return` checks repeated headers, a single body option, and built-in error statuses: `default-errorfiles` is accepted for `414` on HAProxy 3.4 and reported on 3.0. TCP content rules offer `capture` and `track-sc0` operands, then `if` or `unless` after the required values.
- **Literal `if` and `unless`** — `http-request set-header X if` keeps `if` as the header value. A later `unless absent` is still checked as an ACL condition. Profiles without action grammars keep positional validation.
- **Action lists** — HAProxy 3.0 and 3.0r1 no longer offer `http-request cache-store` or `set-status`, `tcp-request content close`, HTTP actions on `tcp-response content`, or TCP actions on `quic-initial`.
- **Extra Versions** — this release still uses version pack API 3. Update HAProxy Language Support first, then Extra Versions 0.1.12 for the matching action grammars on the extra profiles.

## 0.27.8

- **Health-check fetches** — `http-check expect status-code` and log-format operands such as `uri-lf`, `body-lf`, and `hdr` values are checked in the backend health-check context. `status-code path` and `send uri-lf /%[req.hdr(host)]` are reported. Literal `uri` and `body` values keep brackets intact, so `send uri /%[bogus]` stays silent. Only the final URI and body settings are validated: `send uri-lf /%[bogus] uri /ok` is accepted.
- **Inverted expectations** — `http-check expect !!status 200`, `! status 200`, and `! !status 200` are accepted. Completion keeps the `!` prefix, so `!st` completes to `!status`, and offers only invertible matchers. `!custom` and `!min-recv` are reported.
- **HTTP check send and expect** — completion, hover, signature help, and diagnostics share one grammar reading. After `http-check send hdr Host api hdr Accept`, hover describes the second header name, and signature help waits for the header value. Older packs without grammars keep the previous validation path.
- **Extra Versions** — this release still uses version pack API 3. Update HAProxy Language Support first, then Extra Versions 0.1.11 for the matching send and expect grammars on the extra profiles.

## 0.27.7

- **HTTP check arguments** — `http-check send` and `http-check expect` follow structured argument grammars. Completion, hover, signature help, and diagnostics agree on repeated headers, matchers, and missing values. `http-check send hdr Host` reports a missing header value. After `hdr Host api.example.com`, completion offers `hdr` again. `http-check expect status 200` does not offer a second matcher. A send header value `addr` is accepted as a header value, while `http-check connect addr` still checks the address.

## 0.27.6

- **Disabled proxies and quoted options** — a disabled backend still reports `no option httpchk`, `default option tcp-check`, and inherited server conflicts. Quoted options such as `option "httpchk"` and `"track"` participate in those checks. An invalid or incomplete check rule such as `http-check nonsense` or `tcp-check connect addr` reports the syntax error without a second unused-rule warning.
- **Inherited server settings** — completions use the `default-server` settings in effect at the cursor. Hover over a backend or listen header to see the final check settings and follow links to their declarations. Conflict diagnostics also link to the inherited `default-server` source. When inherited `check` conflicts with `track`, a Quick Fix can insert `no-check` on that server or template without changing sibling servers.
- **Check protocol and agent ports** — if a section has both `http-check` and `tcp-check` rules, the unused-rule warning asks you to choose one protocol and does not offer a Quick Fix. An active `agent-check` needs a nonzero `agent-port` or, when that option is absent, a nonzero check `port`. These values can come from `default-server`. The service address port alone does not satisfy the requirement.
- **Extra Versions** — this release still uses version pack API 3. Update HAProxy Language Support first, then Extra Versions 0.1.9 for the matching check and agent-port rules on the extra profiles.

## 0.27.5

- **Health checks** — unused `http-check` and `tcp-check` rules follow the selected protocol in declaration order, including inherited `defaults`. `http-check send-state` and `http-check disable-on-404` do not need `option httpchk`. `no option httpchk` and `no option tcp-check` are reported as unsupported. From HAProxy 3.4, a later `option tcp-check` still leaves earlier unused `http-check` rules. A Quick Fix inserts the matching option only when no protocol is already selected and the protocol is not inherited from `defaults`.
- **Cookie and server options** — `cookie SID preserve` needs `insert` or `indirect`. `rewrite` conflicts with `indirect`, and `insert`, `prefix`, and `rewrite` cannot be combined. On a `server` or `server-template` line, `check` conflicts with `track` unless a later `no-check` disables checks. `init-state` also conflicts with `track` where that release supports it. Inherited `default-server` settings are checked, including overrides declared before each server. Completions hide conflicting options, and hovers explain the selected release’s rules. For `cookie SID preserve`, Quick Fixes offer to add `insert` or `indirect` when compatible.
- **Server option values** — a server’s `cookie` value and `track` target each consume one word. Completions after either value suggest server options.

## 0.27.4

- **ACL fetch delimiters** — `http-request deny if { req.hdr( }` reports one missing `)` on the fetch. The existing ACL `}` is kept. A complete condition such as `{ req.hdr(host) -m found }` stays silent.
- **Delimiter Quick Fix** — Insert missing `)` closes the fetch before that ACL brace, including when a comment follows the condition.
- **Rule order tips** — `http-request` after `default_backend`, and `http-response` after `http-after-response`, are information hints. HAProxy accepts both orders. A later `http-request` after `use_backend` remains a warning, even when `default_backend` is also present.

## 0.27.3

- **Valid forms** — `chroot /var/empty`, `default-path current`, `redirect location /`, and `server … source 0.0.0.0 usesrc localhost:16000` are accepted. `default-path origin` is recognized, and the path after `origin` is optional. Optional arguments are no longer required for directives such as `option httpchk`, `option smtpchk`, and `persist rdp-cookie`. `stats http-request auth` and a named `stats scope` are accepted.
- **Nested values** — a nested value such as `bind … verify bogus` is still reported when it is not one of that keyword’s choices.
- **Comma-separated lists** — `init-addr libc,none`, `init-addr last,127.0.0.1,none`, `resolve-opts allow-dup-ip,ignore-weight`, and `tune.lua.openlibs table,math,io` are accepted. Unknown items, extra IP addresses, more than 10 `init-addr` methods, and `none` mixed with other Lua libraries are reported. Completion suggests remaining choices after a comma.
- **TLS errors and shards** — `bind … ca-ignore-err` and `crt-ignore-err` accept `all`, a number from 1 to 94, or an `X509_V_ERR_*` name. `bind … shards` accepts a number in the selected profile’s range, `by-thread`, and `by-group` from HAProxy 2.8. Shard limits assume the default 64-bit threaded build.
- **Typed values** — `stats timeout` expects a duration, and QUIC reorder ratios expect a percentage from 0 to 100.
- **Extra Versions** — this release still uses version pack API 3. Update HAProxy Language Support first, then Extra Versions 0.1.7 for the matching list checks on the extra profiles.

## 0.27.2

- **Compact artifacts** — built-in schemas, language data, and grammars ship in a smaller compact form. The extension expands them when a profile loads. Hover, completion, diagnostics, and highlighting stay the same.
- **Version and edition hints** — hover and completion details show known release dates, experimental flags, and replacements for the selected profile. Deprecated suggestions appear struck through. When the evidence comes from comparing generated profiles, the editor labels it **First seen**. Enterprise hints apply to the selected release.
- **Lifecycle diagnostics** — `bind-process` warns in HAProxy 2.6 and is an error from 2.7 onward. A removed directive is reported once. Unknown keywords can say when a name requires a later release, or that it is available in HAProxy Enterprise.
- **Replacement quick fixes** — a safe rewrite can change `clitimeout 5s` to `timeout client 5s` while keeping the value and comments. The same token-only rewrite applies to names such as `bind … process` and `http-request set-mark`. Changes that need a decision, such as migrating `reqrep`, get guidance without an automatic rewrite.
- **Extra Versions** — this release uses version pack API 3. Update HAProxy Language Support first, then Extra Versions. An older pack is not loaded.

## 0.27.1

- **Action arguments** — HTTP and TCP rule actions with structured signatures now report a missing or extra argument. `http-request set-header` requires a name and a value. In `http-request set-header X-Flag if`, the word `if` supplies the header value, and a condition can follow that value. Completion suggests header names after `set-header` and sample fetches after `set-var(txn.id)`. Signature help follows the action being typed.
- **Typed values** — literal durations, sizes, ports, percentages, integers, and enums are checked against the selected release. Values such as `timeout client 30seconds`, `tune.bufsize 12mb`, `spread-checks 51`, and `http-response set-status 1000` are reported. Environment substitutions such as `"$COUNT"` stay silent. Limits such as `tune.maxpollevents` and `tune.stick-counters` now come from the schema for that release.
- **Sample fetches** — fetch suggestions follow the current rule’s phase. `status` is offered in `http-response` and warned in `http-request`. The same `sample-fetch-context` warning applies to a named ACL used in a rule where its fetch is unavailable. The check is skipped when the selected schema has no checkpoint names.
- **Sample arguments** — `srv_is_up(api/green)` links `api` to its backend or listen and `green` to that section’s server. In `src,table_gpc(0,cluster/hits)`, `cluster` and `hits` link separately to the peers section and its table. An unqualified table name links to the proxy of that name.
- **Fetch and converter arguments** — more fetches and converters report a missing required argument, including `req.payload(0)`.
- **Extra Versions** — this release uses version pack API 2. Update HAProxy Language Support first, then Extra Versions. An older pack is not loaded.

## 0.27.0

- **Large files** — full diagnostics and symbol indexing now cover up to **25,000 lines** by default, up from 4,000. If you already set `haproxy.diagnostics.maxLines` or `haproxy.symbols.maxLines`, your values still apply. Each feature resumes automatically when the file fits its limit again.
- **Faster editing** — when you insert or delete lines, the extension reuses diagnostics, symbol locations, and section settings for unchanged text. This helps most near the top of a long configuration. Large analysis jobs run in batches so the editor can respond between them. A new edit cancels outdated checks.
- **Diagnostics above the limit** — visible lines still get checks for unmatched quotes, parentheses, brackets, and braces as you edit or scroll. Full diagnostics and signature help pause until the file fits the diagnostic limit.
- **Completion and hover above the symbol limit** — local suggestions and keyword documentation remain available even when the section header is thousands of lines away. Outline and folding also keep working. Features that require the full symbol index, including Go to Definition and Rename Symbol, pause for that file.
- **Workspace indexing** — editing a file skipped for exceeding a limit no longer triggers repeated folder scans. Click the status bar warning to see why files were skipped or which folder limit was reached.
- **Safer renames and diagnostics** — when the workspace index is incomplete or capped, the extension blocks Rename Symbol and the Quick Fix that splits a shared frontend and backend name. It also suppresses missing-reference and unused-symbol diagnostics to avoid false positives.

## 0.26.4

- **Missing timeouts** — an enabled frontend or listen warns when effective `timeout client` is missing or zero after `defaults` and `from` inheritance. An enabled backend or listen with `server` or `server-template` lines warns when `timeout connect` or `timeout server` is missing or zero. In TCP mode, a nonzero `timeout tunnel` satisfies the server timeout. Disabled sections, unresolved `from` chains, ambiguous workspace defaults, and uncertain `.if` settings stay silent. Quick Fixes insert `timeout client 50000ms`, `timeout connect 5000ms`, and `timeout server 50000ms` on the section, on the same-file `defaults`, or by creating a `defaults` block. A local zero value is replaced in place.
- **HTTP request timeout** — a frontend or listen with a local `mode http` gets an information hint when its required timeouts are set and `timeout http-request` is missing or zero. Inherited `mode http` from `defaults` does not trigger the hint.
- **Mixed defaults** — a named `defaults` that is referenced with `from` warns a later proxy that still uses it implicitly. A Quick Fix adds `from <name>`.
- **Unused checks** — `http-check` or `tcp-check` rules, including inherited rules and `option http-check send-state`, warn when `option httpchk` or `option tcp-check` is missing. A Quick Fix inserts the option, or enables it when the section has `no option`.
- **Resolvers, logs, and peers** — a `resolvers` section without `nameserver` or `parse-resolv-conf` is warned. A `log-format` or `log-format-sd` without an effective log target is warned; a Quick Fix inserts `log global` when `global` already has a `log` line. A `peers` section is warned when it has no peer or bind, or when `localpeer` names a missing member. A local peer with no address and no `bind` is an error. `localpeer` can come from another indexed file.
- **Missing backend stubs** — the generated backend includes only the timeouts that the defaults in scope do not already supply.
- **Workspace inheritance** — changing a defaults timeout or `localpeer` in another file refreshes the dependent diagnostics even when no symbol moved.

## 0.26.3

- **Addresses and names** — single-label hostnames such as `server s1 host:80` and `bind myhost:80` are accepted. `cache` and `resolvers` names are checked, including HAPEE module sections.
- **Predefined ACLs** — conditions such as `HTTP_1.0`, `HTTP_1.1`, `HTTP_2.0` and `HTTP_3.0` resolve without a local `acl` line.
- **Bind and server options** — completion and hover follow the option being typed, so `bind :80 ssl cr` offers `crt`. Nested option values are checked, and a trailing option that needs a value is reported when the value is missing.
- **Arguments** — `lua-load` and `stick on` report a missing required argument. `mode /tmp/haproxy.sock` is reported as an unknown mode. Converter argument errors keep their converter diagnostic codes.
- **Runtime variables** — `set-var-fmt(txn.x)` is treated as a variable definition for completion, hover and unused-variable checks.
- **ACL expressions** — an unclosed `(` inside `{ ... }` is reported. Unknown criteria stay quieter when the file loads Lua.
- **Completion and hover** — log-format aliases are offered on prefix slots such as `set-var-fmt`, and not in plain format text that has no `%`. Signature help picks the matching signature. Inherited settings hover includes the end of the section name.
- **Rename** — a `filter-config` instance rename edits the id, such as `T1`, and quoted definition names resolve to the same symbol.
- **Quick fixes** — mixed quote and delimiter closers are applied in order. Missing-ACL stubs are unique per section. A bare `mode` line can be rewritten to `mode http`. A missing backend stub copies the referencing section mode.
- **Workspace index** — duplicate-section and proxy-name collisions are reported even when unused-reference checks are off. Cap status follows the active index. Startup continues after one schema bundle failure.
- **Schemas** — Community profiles no longer offer Enterprise-only `wurfl-*` keywords. HAPEE hover text keeps prose such as “section 5”, and TCP actions include rulesets such as `accept`. Grammar `mode` values follow the schema, including `quic-initial` actions.
- **Extra Versions** — pack language IDs use the same editor defaults as the built-in languages. `http-hardening` follows the same indent rules as other sections.

## 0.26.1

- **Log format variables** — restored completion, hover descriptions, highlighting and validation for aliases such as `%ci`, `%ST` and `%tsc` in HAProxy 2.6, 2.8 and their Enterprise editions. This also covers `log-format-sd`, `error-log-format` and `unique-id-format`.
- **Version selection** — the most specific matching file pattern wins. The picker explains when a file association pins the active file and leaves workspace defaults alone. The status bar identifies the Community fallback when the selected Enterprise edition is unavailable.
- **Server names** — duplicate checks and rename suggestions account for names generated by `server-template`, including overlapping ranges and collisions with explicit servers.
- **Configuration checks** — quoted addresses, backend health checks using `set-var(...)`, PROXY v2 TLV formats, and the `peers` trace source are recognized. Removed directives now get one specific diagnostic.
- **Protocol settings** — stable HTTP/2 and ALPN options no longer require experimental directives. Logging backends accept `server` in `mode log` and the editor no longer suggests changing them to HTTP.
- **Extra Versions** — support for class-specific filter arguments and ordering expressions on HAProxy 3.5 and 3.6-dev.

## 0.26.0

- **Version packs** — an installed extension can add HAProxy releases outside the built-in LTS set. Their versions appear in the version picker, in `haproxy.version`, and in `files.associations`, and use the same completion, hover, diagnostics, and highlighting. **HAProxy Extra Versions** adds 2.4, 2.5, 2.7, 2.9, 3.1, 3.3, 3.5, and 3.6-dev. Without a pack, only the built-in versions are offered.
- **Unavailable versions** — when `haproxy.version` names a release that no installed extension provides, the status bar says so and names the version used instead.
- **Rules between LTS releases** — version-specific diagnostics start at the release that introduced the behaviour, such as 3.1 for the `program` deprecation.
- **PostgreSQL checks** — `option pgsql-check user <username>` is no longer reported as an unknown option.
- **Diagnostics while typing** — a line inside a section that contains only `{`, `""`, or another word that cannot be a directive no longer stops diagnostics for the file. It is reported as an unknown keyword.
- **`enabled` on `server-template`** — no longer reported. HAProxy refuses it only for servers added at runtime, not in a configuration file.
- **Tuning limits** — `tune.stick-counters 0` is accepted, and a negative value is reported from 2.8. `tune.maxpollevents` above 1000000 is now also reported on 2.8, 3.0, and 3.2.
- **Unreachable rules** — on HAProxy 3.4, a `use_backend` with a sample expression such as `%[req.hdr(host)]` again ends later `use_backend` switching when it matches, unless the file has a disabled backend it could select. `default_backend` still stays live. Listen servers shadowed by an inherited `default_backend` are reported, `disabled` and `enabled` are inherited from `defaults`, and `force-be-switch` can select a disabled backend. A rule reported as unreachable is no longer also reported as misplaced.
- **Quoted values** — quoted backend, `defaults`, and ACL names resolve to the same symbol as unquoted ones, with completion and hover. Sample expressions inside quoted action and `log-format` arguments are checked, and literal text in quotes is not.
- **Names and addresses** — proxy names that contain a colon, such as `api:v1`, are no longer reported as missing or unused. `rhttp@` addresses and bracketed IPv6 addresses with a family prefix, such as `ipv6@[::1]:8080`, are accepted.
- **Conditional blocks** — duplicate `server` names are reported when two `.if` blocks can both be active. Changing which `expose-*` flag is active refreshes the diagnostics that depend on it, and the flag counts only in `global`.
- **Completion** — `tcp-request` and `tcp-response` offer their phases, and a finished option, filter, or action no longer offers unrelated keywords.
- **Detection and profiles** — files that start with `userlist`, `program`, `resolvers`, `cache`, or `mailers`, or with a byte order mark, are recognized as HAProxy. A change to `files.associations` that selects another version applies without reopening the file.
- **Workspace symbols** — backends are not reported as unused while the workspace index is incomplete, and go to definition ignores a target that has moved in an open file. Renaming a frontend leaves a `stats scope` that refers to a backend of the same name.

## 0.25.3

- **Faster edits** — a one-line edit reuses unreachable and misplaced rule diagnostics when neither the old nor the new line is a section header, conditional, rule, ACL, persist option, `disabled`, or `be-unpublished`. Repairing `timeout client banana` to `30s` keeps the existing `default_backend` warning. Changing `use_backend`, `option persist`, or `.if 1` still rechecks those diagnostics.
- **Inherited modes** — replacing or deleting `mode`, a section header, or a `.if` / `.elif` / `.else` / `.endif` line refreshes the runtime mode used by later diagnostics. Editing `timeout connect` still reuses the previous modes. After `mode http` is replaced with `retries 3`, a backend that inherited `http` is no longer treated as HTTP.
- **Benchmark CI** — performance benchmarks and VS Code host budgets run from their own workflow on a weekly schedule and on manual dispatch. Every-commit Test checks generated fixtures and threshold files. Publication waits for the candidate Test run.

## 0.25.2

- **Unreachable rules** — a later `use-server` is reported only when persistence applies: `option persist` in the proxy or its `defaults`, or an unconditional `force-persist`. Without persistence the later rule stays live, because the first matching server can be down. The last persist option in the proxy wins even when it is written after the `use-server` lines, a `.if 0` override is ignored, and an earlier conditional `ignore-persist` keeps later `use-server` lines live if `force-persist` follows. `default_backend` is also reported when a later unconditional static `use_backend` always matches. A shadowed switch is reported once when a request-ending rule is declared last.
- **Runtime backends** — `use_backend` with a sample expression such as `%[req.hdr(host)]`, or a variable such as `$backend`, no longer hides `default_backend` or listen servers, because the lookup can fail. On HAProxy 3.4 a later `use_backend` also stays live. On 3.2 and earlier, a matching `%` target still ends later `use_backend` switching. A static switch to a `disabled` or `be-unpublished` backend still does not stop later rules.
- **Always-matching conditions** — `if TRUE` and `unless FALSE` match those built-in names case-sensitively. A declared ACL named `TRUE`, `FALSE`, `true`, or `True` is a normal ACL, so a rule that uses it is not treated as always matching.
- **Numeric `.if` blocks** — `.if 1` is active and `.if 0` is inactive, including `.elif !0`. Inactive lines are skipped the same way as `.if FALSE`. An unknown arm such as `.if defined(EXTRA)` can inherit an earlier stop, but a stop inside that arm does not apply to a sibling, to lines after `.endif`, or to a proxy that inherits the `defaults` section.
- **Rule-flow quick fixes** — when the reported misplaced pair cannot move across a comment, an unclassified line, or a resolved `.if` block, neither move is offered, even if another inversion in the section could be reordered. An unreachable line caused by a stop in `defaults` can be deleted; the move action no longer reorders that `defaults` section.

## 0.25.1

- **Safer rule-flow edits** — misplaced-rule fixes reorder only contiguous classified rules in the same conditional arm and keep equal-stage order. Bulk moves no longer cross `.if` / `.else` / `.endif` boundaries, and the bulk action is omitted when the selected pair cannot move across a comment or other barrier. Terminating-rule moves stay available but are no longer preferred.
- **Rename waits for the workspace graph** — F2 refuses with a retry message while the owning folder index is building, including the first build, and after a failed folder-index build. If eligible files were skipped for line, size, or read limits, or a file profile failed to load, rename is blocked instead of editing only the indexed files. Capped, excluded, or disabled graphs still fall back to the current file.
- **Index status** — **HAProxy: Show Workspace Index Status** reports the active folder, indexed file count, filters, and fallback reason.
- **Profile resolution** — `files.associations` apply to matching files before they are opened, including brace patterns such as `**/*.{cfg,conf}`, and workspace indexing resolves the schema per file URI. Globstar segments stay on directory boundaries, so `prod/**/*.cfg` does not match `production/web.cfg`.
- **Path completion** — a cancelled path search no longer fills a later completion list, and the workspace path cache stays bounded. A cancelled caller no longer discards an in-flight search that a later caller is still waiting on.
- **Quick-fix ranking** — ACL stubs, unused-ACL deletion, and `mode http` inserts or rewrites stay available but are no longer preferred. Duplicate-server rename and missing-backend stubs remain preferred.
- **Release control** — publication waits for a full candidate test run, packages one VSIX from that SHA, and refuses to tag a later commit for an existing version. A `package.json` change that leaves the version unchanged skips publication. A partial-publish retry reuses the VSIX from the run that created the tag and keeps that artifact's recorded digest. A full rerun of that same workflow run reuses the artifact from the earlier attempt. HAProxy `-c` parity stays available as its own workflow and no longer blocks publication when upstream git is unreachable. Performance benchmarks still run on the candidate SHA, but a benchmark failure does not block publication.

## 0.24.5

- **Unreachable rules** — a later `use_backend`, `use-server`, `redirect`, persist rule, or HTTP/TCP/QUIC rule is reported when an earlier always-matching rule already stops that list or ends the request. `default_backend` after an unconditional `use_backend`, an overwritten earlier `default_backend`, listen servers shadowed by `default_backend`, and named `defaults` final rules are included. A quick fix can move the always-matching rule after later rules of the same kind, or delete the unreachable line.
- **Misplaced rules** — a rule that still runs before an earlier line, such as `http-request` after `use_backend`, is reported. A quick fix can move the later rule above the earlier-running one, or move later-running rules to the end of the section.
- **Diagnostics cap warning** — when a file exceeds `haproxy.diagnostics.maxLines`, the status bar shows **HAProxy diagnostics capped** instead of silently skipping the file.
- **HAPEE 3.4r1 modules** — schemas now include 51Degrees update and `51d-set-property-vars`, WAF `iwe`/`crs` directives, programmable UDP (`udp-request`, `udp-check`), OpenTelemetry, Captcha 3.3/3.4 options, and `crt-store` `update`.

## 0.24.4

- **Faster edits** — a directive edit reuses the conditional branch state when no section header or `.if`, `.elif`, `.else`, or `.endif` line changed. Changing `.if FALSE` to `.if TRUE` still refreshes which lines are active.
- **Faster first completion** — completing a directive keyword on a document that has not been indexed yet no longer builds the symbol index first. `balance` on a backend line is offered without that extra pass.
- **Faster bind checks and indexing** — missing-`bind` diagnostics reuse one conditional scan, and symbol indexing skips lines that have no sample-fetch call.

## 0.24.3

- **Inactive `.if` branches** — an inactive section header leaves the following lines in the previous section, so completion, spelling fixes, and `expose-deprecated-directives` stay on that section. An inactive `bind` does not satisfy a frontend, an inactive `lua-load` does not soften unknown fetches or mailers, and an inactive `expose-experimental-directives` does not allow experimental keywords. Duplicate `server` names in exclusive `.if`, `.elif`, and `.else` arms are not reported. The `mode http` fix and the ACL stub use the active section.
- **Sample expressions** — `{ ... }` and `%[...]` in comments and quoted strings are ignored, and escaped quotes are honored. Uppercase fetch names and converter chains inside ACL braces are validated. Completion and hover stay inside the fetch call, so a fetch argument such as `req.hdr(Host)` does not offer actions or an unrelated keyword. `nbsrv(api)` inside expressions, braces, and `log-format` strings is a backend reference.
- **Backend references** — `nbsrv(...)`, `track <backend>/<server>`, and `stats scope <name>` are backend references for missing-reference diagnostics, rename, and completion. `stats scope .` is the current proxy. Completion after `stats scope` offers proxy names and `.`, and completion after `track` offers backends. `track missingbe` without a slash is left alone.
- **ACL and defaults names** — predefined conditions such as `HTTP`, `WAIT_END`, and `REQ_CONTENT` are accepted without a local `acl` line and are not rename targets. `defaults from base` treats `base` as the profile. Multiply negated ACL names such as `!!allowed` resolve to `allowed`.
- **Completion, signature help, and line endings** — path completion replaces the whole path token and quotes paths that contain spaces, `#`, quotes, or backslashes, including `bind` options such as `crt`. Configuration completion is not offered inside comments. Signature help labels optional slots and keeps later arguments on a variadic slot. Parsing, Format Document, and workspace indexing accept lone CR line endings. A backend reference after tab-delimited directives is highlighted.
- **Diagnostics and the workspace index** — diagnostic underlines move when lines are inserted above them, and a branch that becomes active is rechecked. Rename waits with `Workspace symbols are updating` when another open buffer has moved a reference. An open config still classified as Plain Text or Properties is indexed. The workspace graph is built on activation when folders exist and no HAProxy document is open. Nested folders no longer hide parent configs when the first discovery page is full.

## 0.24.2

- **Did-you-mean quick fixes** — an unknown keyword, action, sample fetch, converter, or service can be replaced with a close name from the selected schema. `use-backend` suggests `use_backend`. Up to three suggestions are offered, and the closest is preferred. A name of four characters or fewer must be one edit away; a longer name may be two edits away. Hyphens and underscores count as the same.
- **Removed keyword rewrites** — `clitimeout`, `contimeout`, and `srvtimeout` become `timeout client`, `timeout connect`, and `timeout server`. `tune.chksize` becomes `tune.bufsize`. `bind … process` becomes `bind … thread`.
- **Delimiters, mode, and flags** — an unclosed quote, parenthesis, or bracket can be closed at the end of the line, before a trailing comment. An HTTP-only directive in TCP mode can insert `mode http`, or change an existing `mode` line to `http`. An experimental keyword can insert `expose-experimental-directives` in `global`, creating that section if needed. On 3.2, a `program` section can insert `expose-deprecated-directives` the same way. On 3.4, an unused `expose-experimental-directives` line can be deleted.
- **ACL stubs and leftover tokens** — a missing ACL can be stubbed as `acl <name> always_true` at the end of the section, and an unused ACL line can be deleted. From 2.8, `enabled` can be removed from a `server-template` line. From 3.2, an empty argument such as `""` can be removed. HAProxy 3.0 and earlier do not offer the empty-argument fix.

## 0.24.1

- **Anonymous ACL conditions** — names inside `{ ... }` are sample fetches or ACL criteria, not named ACL references. `{ req.url -i /health }` no longer warns that ACL `req.url` is undefined, and unknown inline fetches are reported as `unknown fetch method`. Named ACLs still resolve in `if` / `unless` conditions and in `{ acl(name) }`.
- **Duplicate server quick fix** — a `duplicate-server` diagnostic can keep the first name and rename a later copy to the next unused name in that section (`s1` to `s2`, `web` to `web_2`). When three or more copies share the name, another fix renames every later copy. An identical later line can be deleted. `use-server` stays on the original name.
- **Commented symbol colors** — commenting a line drops that line's symbol highlighting immediately. `my-backend` on `# use_backend my-backend` no longer keeps the backend color after the rest of the line is a comment.

## 0.24.0

- **Shared section names** — a named `defaults` that shares a name with a `frontend`, `backend`, or `listen` warns on HAProxy 3.2 (`proxy-name-collision`) and is an error on 3.4. A `log-forward` that shares a name with a `frontend`, `backend`, or `listen` is an error on every supported version. A `log-forward` that shares a name with a named `defaults` warns from 3.2. Frontend and backend clashes stay as in 0.23.3.
- **Duplicate server names** — two `server` or `server-template` lines with the same name in one `backend` or `listen` are reported (`duplicate-server`). Without an explicit `id`, this is an error on every supported version. With an `id` on either line, HAProxy 3.0 and earlier stay silent, 3.2 warns, and 3.4 reports an error.
- **Empty arguments** — a quoted empty argument such as `""` or `''` warns on HAProxy 3.2 (`empty-argument`) and is an error on 3.4. HAProxy 3.0 and earlier are unchanged.
- **`program` and mailers** — a `program` section is an error on HAProxy 3.2 unless `expose-deprecated-directives` appears in `global` before it (`deprecated-program-section`). On 3.4 the section is rejected. `email-alert mailers` warns on 3.2 (`deprecated-mailers`). On 3.4 it warns when Lua mailers are not loaded.
- **Removed keywords** — `nbproc`, `tune.chksize`, proxy `grace`, `clitimeout`, `contimeout`, and `srvtimeout` are errors on every supported version (`removed-keyword`). `bind-process` warns on 2.6 (`deprecated-keyword`). `bind … process` is an error from 2.8.
- **Dynamic server `enabled`** — `server-template … enabled` warns on HAProxy 2.8 (`dynamic-server-enabled`) and is an error from 3.0. HAProxy 2.6 is unchanged.
- **Experimental features** — experimental keywords, actions, bind options, and server addresses such as `normalize-uri`, `acme`, `rhttp@`, `quic4@`, and `quic6@` are errors unless `expose-experimental-directives` appears earlier in the file (`experimental-keyword`). On 3.4, setting that flag with no experimental feature in use warns (`unused-experimental-directives`).
- **3.4 value caps** — `tune.stick-counters` outside 1–100 and `tune.maxpollevents` above 1000000 are errors (`invalid-value`).

## 0.23.4

- **Full-line and trailing comments** — an indented `#` line is a single comment in every community and HAPEE grammar for 2.6–3.4. The parser does not scan quotes, keywords, or braces after that `#`. A trailing `#` after a long dotted name stays a comment instead of highlighting stopping before it.
- **Multi-dot filenames** — a name such as `file.name.crt` is highlighted as an unquoted string. The same rule covers `lua`, `pem`, `key`, `cfg`, `txt`, `json`, `xml`, `html`, `so`, and `bin`.

## 0.23.3

- **Frontend and backend names** — on HAProxy 3.2 a frontend and a backend that share a name warn (`proxy-name-collision`); on 3.3 and later the same clash is an error. A quick fix renames them to `FE_<name>` and `BE_<name>` and updates `use_backend`, `default_backend`, `table`, `stats scope`, `track`, and backend or frontend sample fetches. A `listen` that shares a name is still the existing `duplicate-section` warning. HAProxy 3.0 and earlier are unchanged.

## 0.23.2

- **Inherited settings across files** — the inherited-settings hover follows `defaults` chains through the workspace symbol index, not only the current file. A value declared in another indexed file links to that file and shows its path. A proxy with no preceding local `defaults` and no `from` uses the last `defaults` section when exactly one other indexed file supplies it. Several candidate files, a duplicated or missing `from` name, or a cycle across files leave the parent unresolved, because the index has no HAProxy load order. Settings in the current file still win. Extensionless fragments such as `haproxy.d/default` are included when `haproxy.workspaceSymbols.include` matches them.

## 0.23.1

- **`httpclient.*` in `global`** — community and HAPEE 2.6–3.4 highlight, complete, and diagnose the httpclient directives in `global`. 2.6 covers `httpclient.resolvers.id`, `httpclient.resolvers.prefer`, `httpclient.ssl.ca-file`, and `httpclient.ssl.verify`. 2.8–3.4 also cover `httpclient.resolvers.disabled`, `httpclient.retries`, and `httpclient.timeout.connect`. The value after each directive is highlighted.
- **51Degrees (HAPEE)** — Enterprise 2.6r1 recognizes the `global` directives `51degrees-cache-size`, `51degrees-data-file`, `51degrees-property-name-list`, and `51degrees-property-separator`. 2.8r1–3.4r1 also recognize `51degrees-allow-unmatched`, `51degrees-difference`, `51degrees-drift`, `51degrees-use-performance-graph`, and `51degrees-use-predictive-graph`. HAPEE 3.0r1 and 3.2r1 recognize the `http-request` action `51d-set-property-vars`.

## 0.23.0

- Refresh all community and HAPEE schemas, language data, and grammars against the latest supported documentation, using OSS 2.6.37, 2.8.33, 3.0.32, 3.2.28, and 3.4.9 keyword inventories.
- **Inherited settings** — hovering the keyword or name of a `defaults`, `frontend`, `backend`, or `listen` section shows the `mode` and timeout values it inherits from earlier `defaults` sections in the same file. Each value links to the line that sets it. The hover follows `from` chains, uses the nearest preceding `defaults` when the section has no `from`, and leaves out settings the section overrides or that do not apply there (a `backend` keeps `timeout connect` and drops `timeout client`). A `from` name that is missing, duplicated, or not yet defined does not fall back to an implicit profile. Inactive `.if` branches are ignored, and a timeout or `defaults` section whose presence depends on an unknown condition is omitted. Mode-sensitive checks use the same parent chain.
- **Versioned grammar scopes** — community and HAPEE grammars for 2.6–3.4 use distinct TextMate scopes (`source.haproxy.3.2`, `source.haproxy.3.2.r1`, and the other shipped ids) instead of one shared `source.haproxy` scope. Switching version or edition updates highlighting without **Developer: Reload Window**.

## 0.22.4

- **Single-file workspace updates** — saving an indexed config, or changing it outside the editor, refreshes only that file in the workspace symbol graph. Neighbors are not stat’d or read. A burst of edits in the same folder is applied together, so the graph is rebuilt once and cross-file diagnostics refresh once.
- **Unchanged symbol graphs** — an edit that does not add, rename, or retarget symbols updates the stored file without refreshing diagnostics. Folder line and byte totals stay current, so a later edit still respects `haproxy.workspaceSymbols.maxTotalLines` and `haproxy.workspaceSymbols.maxTotalBytes`.
- **Skipped `.cfg` files** — when include globs also match non-HAProxy `.cfg` files, the pass that keeps the real configs does not read those candidates again.

## 0.22.3

- **Scoped workspace indexing** — Git diff previews, folder reordering, and unchanged configuration events no longer trigger workspace-wide scans. Incremental fallbacks rebuild only the affected folder, capped folders stay in single-file mode when opened or edited, and adding or removing roots preserves unrelated folder indexes and discovery caches.

- **Multi-root isolation** — watcher refreshes and batches of edits update diagnostics only in affected roots. Independent root builds no longer cancel each other or repeat completed roots; pending file discovery survives content refreshes. Root changes retain existing watchers, nested-root events have one owner, and removed-root work cannot restore stale indexes. Duplicate watcher events preserve diagnostic caches, unchanged version/edition profiles skip bundle reloads, dirty-state-only document events skip indexing, and comment-only edits respect folder line and byte caps.

## 0.22.2

- **Fetch and converter highlighting** — community and HAPEE grammars for 2.6–3.4 color sample fetches (`req.hdr`, `var`) and converters (`lower`, `ipmask`) separately, including converter calls after a comma inside `%[…]`.
- **Values are not directives** — a directive word used as a value or call argument is no longer highlighted as a directive. `set-header X-Label timeout`, `%[req.hdr(timeout),lower]`, and `set-header X-Label deny` leave `timeout` and `deny` uncolored as keywords. A `setenv` value such as `example.invalid` is not colored as a fetch. `server … check` stays an option. `${CONFIG_DIR}` in double quotes is an environment variable. `.if` predicates `defined`, `feature`, `streq`, `strneq`, `strstr`, `version_atleast`, `version_before`, and `enabled` are builtin functions.
- **Semantic highlighting for symbols** — section names, ACLs, servers, `server-template` names, runtime variables, and environment variables use semantic tokens, with definitions marked separately from references. `use_backend` and `default_backend` names stay `backendReference`.
- **Symbol cap settings** — clicking the **HAProxy symbols capped** status bar item opens `haproxy.symbols.maxLines` without freezing the editor.
- **Minimum VS Code 1.128** — raised the extension engine requirement from 1.125.

## 0.22.1

- Refresh all community and HAPEE schemas, language data, and grammars against the latest supported documentation, using OSS 2.6.35, 2.8.31, 3.0.30, 3.2.26, and 3.4.7 keyword inventories.
- Community 3.4 recognizes the new `jwt.allow_none_alg` directive and no longer offers the reverted `filter-sequence` directive or its phase arguments.

## 0.22.0

- **HAPEE hover text** — Enterprise hovers for 2.6r1–3.4r1 keep each keyword’s or sample’s own description. They no longer include the HTML manual’s section menu (`This keyword is available in sections`, `Usable in :`) or the following item’s text. Hovering `http-request del-header` stays on `del-header`, and hovering `tcp-request connection accept` stays on `accept`.
- **Sample names are not directives** — HAPEE 2.6r1 and 2.8r1 no longer treat sample fetches and converters (`base64`, `sha1`, `length`, and similar) or manual headings (`section 6`, `section 10`) as configuration keywords. Those names stay available as samples, and they are not highlighted, completed, or diagnosed as directives. A separator line is no longer a sample converter.
- **Example tokens are not converters** — HAPEE 3.0r1 and 3.2r1 no longer treat documentation examples as sample converters (`map_match`, `map_match_output`, `ip`, `int`, `str`, `|`, and `2.22.246.0/23`).
- **`http-request set-retries`** — HAPEE 3.0r1 highlights and documents `set-retries` as an `http-request` action.
- **`dns-accept-family`** — HAPEE 3.0r1 highlights the argument after `dns-accept-family`.
- **`filter decomp-req` and `filter decomp-res`** — HAPEE 3.4r1 recognizes these decompression filters for highlighting, completion, and diagnostics.
- **`fcgi-app` and `docroot`** — HAPEE 2.6r1 and 2.8r1 highlight the value after `fcgi-app` and `docroot`. 2.8r1 also highlights the value after `shards`.

## 0.21.2

- **Properties files** — content-based language detection now covers documents opened as Properties, not only Plain Text. A `.cfg` file that VS Code classifies as Properties is switched to HAProxy when it matches the same section grammar as in 0.21.0, including files already open when the editor finishes starting.
- **Version from file associations** — an explicit `files.associations` entry for a bundled language id (`haproxy-3.2`, `haproxy-3.2r1`, and the other shipped ids) selects that community or HAPEE release for the matching file, ahead of `haproxy.version` and `haproxy.edition`. An association that is not a supported release keeps the configured version.
- **Digit-leading proxy names** — `use_backend` and `default_backend` names that start with a digit (for example `default_backend 123-api`) are indexed as backend references. Those backends are no longer reported unused, and the reference is no longer missing, in the current file and across the workspace graph.

## 0.21.0

- **HAProxy Enterprise 3.4r1** — choose **3.4 HAPEE** from the version status bar (or set `haproxy.version` to `3.4` and `haproxy.edition` to `hapee`) to load the Enterprise schema, language data, and TextMate grammar (`haproxy-3.4r1`). It keeps the community 3.4 keyword set, adds Enterprise keywords from the 3.4r1 manual, and includes the same optional modules as 3.2r1 (WAF, response-body injection, UDP, SAML, Captcha, Bot Management, OIDC, and RHI).
- **Content-based language detection** — the editor language follows the file contents. A column-0 `frontend` or `backend` line, or a hyphenated section such as `http-errors`, selects HAProxy on its own (including when that line is the first line of the file). `global`, `defaults`, `listen`, `peers`, and the other short section names select HAProxy only after a following HAProxy directive (`daemon`, `maxconn`, `mode http`, `bind`, `peer`, and similar). Blank lines, `#` comments, and `.if` / `.diag` preambles before the first section are ignored. A `.cfg` file that never opens with a section header stays plain text, including directive-only fragments and nginx-style files. Switching a detected file back to Plain Text keeps that choice for the open editor. Workspace symbol discovery is unchanged and still uses `haproxy.workspaceSymbols.include`. To treat every `.cfg` file as HAProxy, set `"*.cfg": "haproxy"` in `files.associations`.

## 0.20.4

- **Format line endings** — new `haproxy.format.lineEnding` setting (`lf` / `crlf` / `preserve`, default `lf`). Format Document and Format Selection rewrite endings accordingly; language defaults also set `files.eol` to LF for HAProxy configs.

## 0.20.3

- **Refreshed bundled docs** — hover text for `req.ssl_*` fetches includes the ClientHello and Encrypted Client Hello limits, `ssl_*_dn` fetches note embedded NUL bytes, and the `bytes` converter description matches the current manual. Community and HAPEE schemas for 2.6–3.4 pick up the same wording.
- **`base32+src` and `url32+src`** — these sample fetches are recognized in the community schemas for 2.6–3.4, so completion and diagnostics accept them.
- **Filter highlighting in rules** — HAProxy 3.4 highlights `filter` names such as `compression`, `comp-req`, and `comp-res` inside rule actions.
- **HAPEE converter hover** — a `bytes()` example line is no longer treated as a sample converter in 3.0r1 and 3.2r1.

## 0.20.2

- **ACL flag and match-method hovers** — hovering ACL flags (`-i`, `-f`, `-m`, and similar) and match methods after `-m` (`beg`, `dir`, `dom`, `ip`, `reg`, and similar) shows the matching schema docs instead of a generic keyword hover. Bundled schemas and language data for 2.6–3.4 (community and HAPEE) include clearer ACL flag and match-method descriptions.

## 0.20.1

- **Faster edits on large configs** — parse, analysis, diagnostics, and symbol indexing share one per-document session instead of four separate caches. Scope lookup for a line no longer scans the whole file.

## 0.20.0

- **HAProxy Enterprise (HAPEE) edition** — choose **2.6 / 2.8 / 3.0 / 3.2 HAPEE** from the version status bar to load the matching Enterprise schema, language data, and TextMate grammar (`haproxy-3.2r1`, not the community `haproxy-3.2` files). Generated schemas preserve the complete OSS base and add Enterprise core/module syntax. HAPEE 3.4 is not available yet.

## 0.19.6

- **Runtime variables** — indexes `set-var` / `set-var-fmt` definitions (including converters and global unparenthesized `set-var <name>`) and `var(...)` / `%[var(...)]` / `unset-var(...)` references. Completion inside those parentheses suggests known names plus `proc.` / `sess.` / `txn.` / `req.` / `res.` / `check.` scopes. Hover on the name peeks the defining line; Go to Definition, Find References, and Rename follow the name. Missing `var()` / `unset-var()` names warn (`missing-reference`); unused `set-var` lines hint (`unused-variable`). Variables set or read only from Lua can false-positive, same as unused ACLs.
- **Nested brackets in quoted log formats** — `log-format-sd` strings such as `"$alias[sd-id key=%[var(txn.x)]]"` no longer treat the first `]` as the end of the outer `[…]`. The opening bracket stays matched, and delimiter diagnostics also check `[` `]` inside the quoted string.

## 0.19.5

- **Frontend vs backend vs listen names** — a `frontend` and a `backend` may share a name without a duplicate-section warning. A `listen` with the same name still conflicts with both because it is both a frontend and a backend. `use_backend` and `default_backend` completion, Go to Definition, Find References, Rename, hover, and unused/missing-reference diagnostics resolve to backends and listens, not a same-named frontend.
- **Case-sensitive symbol names** — `backend api` and `backend API` are distinct. Duplicate-section diagnostics, navigation, completion, and rename match the exact name instead of folding case.
- **Comments and backslash escapes** — an unprotected `#` starts a comment even when it is joined to a token (`global#comment`, `a#b`). Escapes work outside quotes and in double quotes (`\#`, `\ `); backslashes stay literal in single quotes. Format Document and delimiter diagnostics follow the same rules.
- **Workspace indexing** — file watchers and rebuilds stay inside `haproxy.workspaceSymbols.roots` include globs. Configs that open with `.if` / `.endif` or status directives (`.diag`, `.notice`, `.warning`, `.alert`) before the first section are indexed. Go to Symbol in Workspace no longer needs an active HAProxy editor.

## 0.19.4

- **Faster diagnostics on large configs** — unused-symbol and missing-reference hints reuse per-line results instead of rechecking every directive when only those hints need to refresh, and first-time indexing of a large file skips extra per-line work that is only needed while editing.

## 0.19.3

- **Faster unused-symbol diagnostics while editing** — changing a line that does not add, rename, or retarget symbols (for example `global` `maxconn`) no longer rebuilds unused-symbol and missing-reference diagnostics in other open files. Adding or changing a named section or a `setenv` / `presetenv` still refreshes those diagnostics across the workspace graph, as in 0.19.2.

## 0.19.2

- **Multi-root workspace indexing** — each VS Code workspace folder is indexed and capped on its own. Opening a multi-root workspace, or a workspace-wide rebuild with no HAProxy tab focused, no longer scans every root as one global graph, so duplicate-section warnings and file/line/byte limits stay per folder.
- **Split-config named sections and environment variables** — adding or changing a named section (`backend`, `cache`, `userlist`, `resolvers`, and similar) or a `setenv` / `presetenv` in one indexed file now updates unused and missing-reference diagnostics in open files that reference it, matching the named-defaults refresh from 0.19.1. Go to Definition, Find References, and Rename follow those names across the workspace graph. Environment variables are still never reported as missing references (OS-supplied `$VAR` names remain valid without a `setenv`).

## 0.19.1

- **Split-config defaults diagnostics** — adding or changing a named `defaults` profile in one file (for example `haproxy.d/defaults.cfg`) now updates unused-profile and missing-`from` diagnostics in open frontend and backend files. The workspace graph revision invalidates the diagnostics cache, and nested files in the same folder refresh immediately after the index update instead of keeping stale unused/unknown results.

## 0.19.0

- **Signature Help** — parameter hints for directive signatures from the schema (triggered on space and comma), with the active argument highlighted as you type (e.g. `errorfile 400 |`).
- **Path completion** — suggests workspace files for path-typed arguments such as `errorfile`, `lua-load`, and `bind … crt`.
- **Document highlights and backend semantic highlighting** — occurrences of the symbol under the cursor are highlighted in the current file (definitions vs references). `use_backend` and `default_backend` names use a dedicated `backendReference` semantic token.
- **Go to Symbol in Workspace** — `Ctrl+T` / `Cmd+T` searches indexed section definitions (frontends, backends, listens, defaults profiles, and other named sections) across the workspace graph.
- **Create backend stub Quick Fix** — a missing `use_backend` / `default_backend` reference can insert a stub `backend` section at the end of the file.
- **Format Selection** — range formatting preserves intra-line spacing for smaller diffs while still applying section indent.
- **Editor indent and word selection** — Enter after a section header indents the next line; `#` comments stay unindented; double-click and word navigation treat HAProxy names such as `use_backend` as a single word.
- **Conditional `.if` branches** — known predicates (`true`, `false`, quoted `streq(...)`) mark inactive `.elif`/`.else` blocks so diagnostics and symbol indexing skip dead branches. Unknown predicates (e.g. `defined(...)`) stay active on all arms.
- **Lua-aware sample diagnostics** — unknown fetches and converters are hints instead of errors when the file loads Lua (`lua-load` / `lua-load-per-thread`).
- **Dynamic backend names** — computed `use_backend` targets such as `%[var(http_host)]`, `be_%[req.hdr(host)]`, and `map(...)` are not reported as missing references.
- **Broader named-section symbols** — navigation, completion, unused-section hints, and missing-reference checks cover `mailers`, `http-errors`, `fcgi-app`, `healthcheck`, `ring` (`log ring@name`), `server-template`, peer/mailer/nameserver members, and related section types. `table` references a stick-table proxy section.
- **`haproxy.symbols.maxLines`** (default `4000`) — per-document symbol indexing is skipped above this line count (navigation, rename, symbol completion, and semantic highlighting). A status bar warning appears when the active file is capped.
- **Workspace graph roots and default caps** — `haproxy.workspaceSymbols.roots` limits discovery to directories such as `haproxy.d` (this is not HAProxy `-f` load order). Default folder caps are `maxFiles` 500, `maxTotalLines` 200000, `maxFileBytes` 2 MiB, `maxTotalBytes` 50 MiB, and `maxLineBytes` 64 KiB (`0` remains unlimited). **HAProxy: Open Workspace Symbol Settings** opens these settings.

## 0.18.3

- **Section header `from` completion** — suggests `from` after a named `defaults`, `frontend`, `backend`, or `listen` section (and after anonymous `defaults `), so inheritance from a defaults profile can be completed without typing the keyword first. Profile-name suggestions after `from` are unchanged. Sections that cannot inherit (`cache`, `peers`, and similar) are not offered `from`.

## 0.18.2

- **Section header extra-argument diagnostics** — warns on unexpected extra tokens in section headers: spare tokens in proxy section names (e.g. `frontend web extra`), address-like tokens on proxy section headers (e.g. `frontend web :443`, `listen stats *:8888`), tokens after `from profile` (e.g. `defaults from base extra`, `frontend web from base extra`, `frontend web from profile *:443`), and extra arguments on simple named sections (e.g. `peers p1 extra`).
- **Removed `legacy-bind-syntax` diagnostic** — section-header address tokens are reported as `extra-argument` instead of a separate legacy-bind code.
- **Fixed `defaults from profile` section headers** — `defaults from profile` is parsed as inheriting a named defaults profile; `from` is no longer treated as the section name for invalid-name checks.
- **Stricter defaults-profile references on section headers** — schema wildcard reference patterns match only when `from` immediately follows the section name, so `frontend web extra from base` no longer indexes `base` as a defaults-profile reference.

## 0.18.1

- **Fixed false `extra-argument` diagnostics on variadic slots** — argument validation now uses the variadic tail slot when placing tokens beyond the fixed slot list, so directives such as `stick-table … store gpc0,http_req_rate(10s)` no longer report spurious extra-argument warnings.

## 0.18.0

- **Refreshed bundled schemas (2.6–3.4)** — regenerated schema and language data with updated reference patterns, statement rules, and conditional-directive metadata. Adds `fcgi-app` as a recognized section type and explicit rules for `option` lines and environment-variable directives (`setenv`, `presetenv`, `unsetenv`, `resetenv`).
- **Schema-driven conditional directives** — `.if`, `.elif`, `.else`, `.endif`, and status directives (`.diag`, `.notice`, `.warning`, `.alert`) are loaded from bundled language data with version-specific documentation links instead of hardcoded descriptions.
- **Defaults profile on section headers with extra tokens** — symbol indexing, navigation, and completion follow schema reference patterns so a defaults profile after `from` is recognized even when the section header has additional tokens (e.g. `frontend web extra from base`).
- **Schema-driven section header parsing** — section headers, bind/entry-point diagnostics, and Format Document use the version-specific section header set and `from` modifier from the active schema.
- **Format Document comment handling** — comment splitting during format matches the parser (a `#` inside a quoted string is no longer treated as starting an inline comment).
- **Supported HAProxy versions discovered from bundled schemas** — the version quick-pick and status bar enumerate releases from `schemas/haproxy-*.schema.json` at activation (listed in the HAProxy output channel).
- **Workspace index logging and cap tracking** — schema load failures for a folder are logged to the HAProxy output channel; fixed capped-folder warnings firing incorrectly during multi-folder index rebuilds.

## 0.17.2

- **Per-workspace-folder HAProxy version for language services** — completion, diagnostics, hover, formatting, and the workspace symbol graph now use each file’s workspace-folder `haproxy.version` setting, not just syntax highlighting. Multi-root workspaces can use different HAProxy releases in different folders (e.g. `2.6` in one repo and `3.4` in another) without cross-folder interference.
- **`haproxy.version` resource scope** — the version setting can be configured per VS Code workspace folder (status bar quick-pick still updates the active file’s folder).
- **Per-version schema bundle cache** — schema and language data are loaded and cached per HAProxy version; changing a folder’s version reloads only the affected bundle and refreshes open documents in that folder.
- **HAProxy output channel** — logs extension activation, configured version per folder, schema bundle load results, workspace index rebuild stats (indexed/skipped files, cap reasons), and a support snapshot for troubleshooting (View → Output → **HAProxy**).

## 0.17.1

- **Opt-in workspace size limits** — `haproxy.workspaceSymbols.maxFiles`, `haproxy.workspaceSymbols.maxTotalLines`, `haproxy.workspaceSymbols.maxFileBytes`, `haproxy.workspaceSymbols.maxTotalBytes`, and `haproxy.workspaceSymbols.maxLineBytes` now default to `0` (unlimited). Set a positive value to cap indexing; when a configured folder-wide cap is exceeded, cross-file navigation, rename, completions, and missing-reference checks in that folder fall back to single-file behavior.

## 0.17.0

- **Diagnostic suppression** — suppress a specific same-line diagnostic with `# haproxy: ignore=<code>` (comma-separated for multiple codes, e.g. `# haproxy: ignore=unknown-action,unknown-keyword`). Useful for runtime module keywords such as `module-load` / `module-path` that are not in the bundled schema. A Quick Fix adds or extends the ignore comment on the line.
- **Workspace byte limits** — new settings `haproxy.workspaceSymbols.maxFileBytes` (default `1000000`), `haproxy.workspaceSymbols.maxTotalBytes` (default `20000000`), and `haproxy.workspaceSymbols.maxLineBytes` (default `8192`). Files or lines over these limits are skipped during indexing; when a folder’s total indexed bytes exceed `maxTotalBytes`, cross-file navigation, rename, completions, and missing-reference checks in that folder fall back to single-file behavior.
- **Workspace index capped indicator** — when workspace symbol limits are exceeded for the active file’s folder, a status bar warning appears with a command to open workspace symbol settings; a one-time notification is shown when a folder first becomes capped.
- **Per-workspace-folder syntax highlighting** — each open HAProxy document uses the TextMate grammar for its workspace folder’s `haproxy.version` setting (version-specific language IDs such as `haproxy-2.6` and `haproxy-3.2`). The version status bar and quick-pick reflect the active file’s folder.
- **HAProxy config detection for workspace indexing** — only `.cfg` files whose first non-comment line is a known section header are indexed, so unrelated `.cfg` files matched by include globs are skipped.
- **Cross-file rename guard** — Rename Symbol is rejected when multiple definitions of the same name exist in the same scope across indexed files, with guidance to narrow `haproxy.workspaceSymbols.include` or disable workspace symbols.

## 0.16.0

- **Cross-file Rename Symbol** — when the workspace symbol graph is active, Rename Symbol updates all matching definitions and references across indexed files in the same workspace folder (e.g. renaming `api` updates both `backend api` in `backends/api.cfg` and `use_backend api` in `frontends/web.cfg`). Duplicate names in the same scope are rejected workspace-wide.
- **Incremental workspace symbol graph** — editing a `.cfg` file updates only that file in the graph instead of rescanning the whole folder; file watchers use per-folder include globs and respect exclude patterns on create/change/delete events.
- **Faster reopen and tab switching** — parsed config, symbol index, and diagnostics are cached by file URI and content fingerprint; reopening an unchanged file or switching back to a recently viewed tab reuses the warm cache and refreshes diagnostics immediately.

## 0.15.4

- **Symbol reference completion** — suggests defined symbol names when typing at reference positions: backends (`use_backend`, `default_backend`), defaults profiles (`from`), scoped ACLs and predefined ACLs in `if`/`unless` conditions, servers, filters (including comma-separated filter-sequence references), cache, resolvers, peers, and userlists (`cache-use`, `resolvers`, `http_auth(…)`, etc.). Each item shows its symbol kind in the detail field (e.g. `backend`, `ACL`).
- **Cross-file symbol completion** — when the workspace symbol graph is active, completion includes definitions from other indexed files in the same workspace folder, with scoped symbols limited to the current section.
- **Defaults profile on section headers** — completion works on the profile name in `frontend … from profile` and `listen … from profile` section headers.

## 0.15.3

- **Cross-file symbol hover** — when the workspace symbol graph is active, hovering a reference whose definition lives in another indexed file shows that definition in a `haproxy` code block (full section body for section definitions, e.g. the whole `backend api` block from `backends/api.cfg` when hovering `use_backend api` in a frontend file), with a **Peek Definition** link.
- **Full-section same-file symbol hover** — reference hovers for section definitions in the current file now preview the entire section block, not just the header line.
- **Symbol hover before action docs** — symbol definition previews take precedence over rule-action documentation when both could apply on the same token.

## 0.15.2

- **Per-folder workspace symbol graphs** — the workspace symbol graph is built separately for each VS Code workspace folder that has open HAProxy files. Include/exclude globs are resolved with `RelativePattern` per folder, so split `haproxy.d` layouts work in multi-root workspaces without mixing symbols across unrelated repos.
- **Per-folder limits** — `haproxy.workspaceSymbols.maxFiles` and `haproxy.workspaceSymbols.maxTotalLines` apply per workspace folder; when a folder exceeds its limits, navigation and symbol diagnostics in that folder fall back to single-file behavior while other folders keep the graph.
- **Higher default `maxFiles`** — `haproxy.workspaceSymbols.maxFiles` default raised from `300` to `1000`.
- **Include globs gate indexing** — only files matching `workspaceSymbols.include` are indexed; an open `.cfg` outside the configured globs does not join the workspace graph.
- **Conventional default defaults profile** — `defaults default` is no longer reported as an unused defaults profile.

## 0.15.1

- **Windows workspace symbol graph** — file URI keys are normalized case-insensitively on Windows so the workspace graph reliably matches open editors to indexed files. Fixes cross-file Go to Definition, Find References, missing-reference/unused-section diagnostics, and duplicate-section warnings when `findFiles` and the active editor use different URI casing for the same path.

## 0.15.0

- **Workspace symbol graph** (enabled by default) — indexes matching workspace `.cfg` files into a shared symbol graph for split HAProxy layouts. New settings:
  - `haproxy.workspaceSymbols.enabled` (default `true`)
  - `haproxy.workspaceSymbols.include` (default `**/*.cfg`)
  - `haproxy.workspaceSymbols.exclude` (default `.git`, `node_modules`, `dist`, `out`, `vendor`)
  - `haproxy.workspaceSymbols.maxFiles` (default `300`)
  - `haproxy.workspaceSymbols.maxTotalLines` (default `100000`)
  - `haproxy.workspaceSymbols.debounceMs` (default `750`)
    The graph rebuilds after workspace file changes (debounced) and falls back to single-file behavior when disabled or when file/line limits are exceeded.
- **Cross-file Go to Definition and Find References** — when the workspace graph is active, jump from a reference in one file to section definitions in another (backend, cache, resolvers, defaults profile, etc.); Find References lists declaration and usages across indexed files.
- **Cross-file missing-reference and unused-section diagnostics** — a backend referenced only from another file no longer gets `missing-reference` or `unused-section` warnings; unresolved references are checked against workspace definitions, not just the current file.
- **Duplicate section warnings** — warns when the same named section is defined in more than one indexed file (`duplicate-section`): proxy sections (frontend/backend/listen), named defaults profiles, cache, userlist, resolvers, and peers.
- **Environment variable symbols** — within a file, indexes `setenv` / `presetenv` definitions and references from `unsetenv` / `resetenv`, double-quoted `$VAR` / `${VAR}` / `${VAR-default}` / `${VAR-sub}`, and `env(VAR)` sample fetches. Supports Go to Definition, Find References, and Rename (single-file) with env-specific name validation. Environment variables are never reported as missing references; external names without a local `setenv` simply have no definition target.

## 0.14.7

- **Go to Definition for proxy sections** — jumping to a backend, frontend, or other section definition now highlights the full section (header plus body) instead of only the header line.
- **Symbol hover on section references** — the definition preview shows the entire section when the target is a proxy section.
- **ACL criteria in inline conditions** — ACL-only criteria such as `path_beg` inside `{ … }` blocks are no longer mistaken for ACL name references in symbol indexing, missing-reference warnings, or navigation.

## 0.14.6

- **Minimum VS Code 1.125** — raised the extension engine requirement from 1.105.

## 0.14.5

- **Quoted regex in ACL conditions** — parentheses inside single- or double-quoted `-p` patterns (e.g. `-p "^(?!www\.).*"`) no longer trigger false inline-expression delimiter errors.
- **Dynamic `use_backend` targets** — `use_backend %[var(...)]` is no longer indexed as a backend reference or reported as a missing proxy section.
- **Inline sample fetches in conditions** — tokens such as `var(http_host)` inside `{ … }` blocks are no longer mistaken for ACL name references in symbol indexing, missing-reference warnings, or navigation.

## 0.14.4

- **Chained ACL references in conditions** — Go to Definition, Find References, Rename, symbol hover, missing-reference warnings, and unused-ACL hints now recognize ACL names chained after `if`/`unless` (implicit AND), including negated forms (`!acl_name`) and mixes with `&&` / `||` / parentheses (e.g. `if is_static !is_image !is_video`, `if !acl_name_1 acl_name_2 { … } || !acl_name_1`). ACL names inside `{ … }` inline blocks are still indexed; chained-reference detection stays outside braces so sample fetches after `{` are not mistaken for ACLs.

## 0.14.3

- **Go to Definition and Find References** — work at any cursor position within a symbol reference name (e.g. any character of `api` in `use_backend api`); falls back to parser-based symbol resolution when the exact index span does not match.
- **Symbol hover Peek Definition** — reference hovers again include a **Peek Definition** link below the defining-line preview.

## 0.14.2

- **Fixed `balance url_param` validation** — accepts the optional `check_post` modifier plus trailing arguments (e.g. `balance url_param session_id check_post 64`). Schemas 2.6–3.4 now model a variadic tail slot; argument validation runs for open-ended models when enum slots are present and no longer mis-treats `check_post` as starting a keyword/value pair.

## 0.14.1

- **Symbol hover on references** — hovering a symbol reference (e.g. `use_backend api`, `default_backend api`, `if is_api`) shows the defining line in a HAProxy code block. No hover on the definition itself or when the reference has no definition in the file.
- **Symbol hover priority** — the definition preview takes precedence over directive argument documentation on reference tokens, so `use_backend` / `default_backend` backend names show the backend header instead of generic argument docs.
- **Diagnostics settings fix** — toggling `haproxy.diagnostics.unusedSymbols` or `haproxy.diagnostics.missingReferences` now correctly refreshes document-level diagnostics instead of reusing a stale cached result when the symbol index is unchanged.

## 0.14.0

- **Missing-reference warnings** — new setting `haproxy.diagnostics.missingReferences` (default on). Warns when a named reference has no definition in the current file: ACL, backend, cache, peers, resolvers, userlist, or named defaults profile (`missing-reference`).
- **Rename Symbol** — rename a backend, ACL, defaults profile, server, or other indexed symbol; all in-scope references in the file are updated. Invalid characters and duplicate names in the same scope are rejected.
- **Symbol hover** — hover on indexed names shows symbol kind, the definition line (or that none exists in this file), a reference count, and a **Peek Definition** link when a definition is found.
- **Refreshed schemas (2.6–3.4)** — generated metadata now drives address/port policies, log-format slot boundaries, section and keyword sets, sample-expression types, and symbol indexing rules (section definitions, scoped ACL/filter/server symbols, sample-fetch references such as `http_auth(userlist)`, and `filter` self-references). Hardcoded fallback lists were removed.
- **Faster diagnostics on edits** — unused-symbol and missing-reference diagnostics reuse the symbol index across recomputes when it has not changed; entry-point no-bind checks read bind/section keywords from the schema.
- **Faster cold symbol index** — on first open of a large file, the index skips per-line fingerprint hashing and per-line site maps until hover, rename, or go-to-definition needs them; incremental edits after the first build still track fingerprints for patch updates.

## 0.13.6

- Improved `bind`/`server` line-option validation — value-taking keywords no longer consume the next option as their argument (e.g. `cookie check`); optional keyword/value pairs and enum-style slots are handled more reliably.

## 0.13.5

- Fewer false delimiter warnings on `http-request set-header` values using log-format flag blocks with bracketed sample expressions (e.g. `%{+Q}[ssl_c_s_dn]`, `%(var)[ssl_fc]`).

## 0.13.4

- Smaller published extension package — dev files, doc fixtures, and repo-only assets are excluded from the Marketplace/Open VSX install.
- Updated Marketplace listing (description, categories, gallery banner).

## 0.13.3

- Improved escaping in hover markdown for inline code and table cells.

## 0.13.2

- Warns when a `frontend` or `listen` section has no `bind` or `bind-process` directive and cannot accept connections (including when bind would need to come from inherited defaults in the same file).
- Frontends and listens are no longer reported as unused sections; unreachable entry points get the no-bind warning instead.
- Unused backend hints use a clearer message — `Backend '…' is never referenced by use_backend or default_backend`.

## 0.13.1

- Fixed unused section fading: unreferenced section blocks (backends, cache, userlist, resolvers, peers, named defaults) again use unnecessary-code diagnostics across the full section, not just a squiggle on the header keyword.

## 0.13.0

- Refreshed generated HAProxy 2.6, 2.8, 3.0, 3.2, and 3.4 schema, language data, and TextMate grammars.
- Improved hover documentation completeness for generated directive docs, including fuller `http-request` and `capture request header` prose and preserved examples on directive, action, and option argument hovers.
- Fixed rule-action hover precedence so parenthesized actions such as `set-var(txn.hostheader)` show action docs, while sample fetches such as `req.hdr(host)` show sample-fetch docs instead of falling back to `http-request`.
- Improved highlighting for generated rule actions such as `cache-use` and `cache-store`.
- Server lines are no longer flagged as unused; `use-server` is optional and backend pool members are valid without it.
- Unused ACL lines use full-line unnecessary-code diagnostics; unused section headers show squiggles on the section keyword only.

## 0.12.11

- Unused symbol hints are enabled by default and fade entire ACL lines (not just the symbol name).
- Removed the separate `haproxy.diagnostics.unusedSymbols.sections` setting; section blocks are included whenever unused symbol hints are on.
- Hover on sample fetches such as `req.hdr` in rule actions (e.g. `http-request set-var(...) req.hdr(host)`) shows fetch docs instead of the parent directive.

## 0.12.10

- Format Document collapses multiple blank lines between sections to one, removes trailing blank lines at end of file, and keeps blank lines within a section.

## 0.12.9

- Section header completion while typing — partial names like `fron` or `back` suggest `frontend` and `backend`.
- Section headers are offered on new top-level lines (empty files and between sections), but not on indented blank lines inside a section or on section name tokens.
- Section completion list follows the full schema section header set for the active HAProxy version.

## 0.12.8

- Server `usesrc` option — validation and hover for `client`/`clientip`, `hdr_ip(...)`, and address forms; schema metadata added across supported versions.
- Fixed `source` argument validation on server lines when followed by `usesrc`.
- Fewer false bracket/quote warnings inside ACL conditions (`{...}`) and `%[...]` sample expressions.
- Refreshed schemas (2.6–3.4) with corrected `source` address slots and `usesrc` line-option semantics.

## 0.12.7

- Faster Go to Definition and Find References on large configs — symbol index is reused when a single-line edit does not change symbol names.
- Format Document, folding, and the document outline use schema section headers for the active HAProxy version.
- Shared per-line semantic context improves directive-argument completion and hover consistency.

## 0.12.6

- Section parsing follows schema-defined section headers, staying aligned with each supported HAProxy version.
- Clearer error when schema or language data fails to load (corrupt or incomplete bundle files).
- Switching HAProxy version fully refreshes cached language data, indexes, and section configuration.

## 0.12.5

- Fixed `userlist user` validation — `password` and `insecure-password` are recognized as separate option keywords (e.g. `user alice insecure-password … groups admins`).
- Refreshed schemas (2.6–3.4) with corrected pipe-separated enum values in argument models.

## 0.12.4

- Rule-action hover resolves parenthesized names (e.g. `set-var-fmt(txn.foo)`) and prefers the current ruleset's action list.
- Improved `bind`/`server` line-option validation and hover — correct manual chapters (5.1/5.2), optional keyword/value groups, and missing-argument checks for value-taking options.
- Fixed argument validation for `log` optional groups, `stick-table type` store arguments, and similar variadic trailing slots.
- Refreshed schemas and 3.4 grammar for corrected line-option semantics and `tune.h2.fe.max-concurrent-streams` highlighting.

## 0.12.3

- Argument validation stops at `if`/`unless` — condition tokens are no longer counted as missing or extra directive arguments.
- Fewer false wrong-context warnings on `bind`/`server` options when the schema has no mode context for that option group.
- Faster diagnostics — delimiter checks skip lines without brackets or quotes; nested-keyword validation runs only on relevant statement types.

## 0.12.2

- Refreshed keyword data for all supported versions (2.6–3.4) — bind/server line options now carry schema metadata for parent context, manual chapter, and value-taking behavior.
- Improved bind/server validation — enum slot values are no longer misread as nested options when scanning option arguments.
- Go to Definition and Find References for resolvers, peers, cache, and `filter-sequence` lists are driven by schema reference patterns instead of hardcoded heuristics.
- Statement layout and symbol indexing use schema `match_tokens` rules; legacy http/tcp action and phase fallbacks removed.

## 0.12.1

- Go to Definition and Find References now reuse the scope index built during symbol indexing instead of rescanning lines on each request.

## 0.12.0

- Completion, hover, and diagnostics now share unified line analysis — bind/server option spans, rule actions, and statement layout are interpreted consistently across all language features.
- Faster completion, hover, and diagnostics on large configs from precomputed keyword indexes, schema lookup caches, and a shared section-outline pass reused by outline, folding, and unused-symbol hints.
- Faster Go to Definition and Find References — symbol scope is recorded during indexing instead of backward line scans.
- More reliable diagnostic updates when editing, switching HAProxy versions, or closing documents.

## 0.11.4

- Faster edits on large configs — incremental parsing and per-line diagnostic caching reuse unchanged lines instead of reprocessing the whole file on every keystroke.
- Mode-aware diagnostics cache section runtime modes across edits when mode/section headers are untouched.

## 0.11.3

- Outline, folding, and unused-section hints use precise section end positions instead of spanning the full line width.

## 0.11.2

- Faster diagnostics on large configs — cached keyword lookups, reused per-line statement rules, and indexed symbol references cut full-pass time roughly in half on stress fixtures; unused-symbol hints benefit from the same work.

## 0.11.1

- Log-format flag hover fixed for `+Q`, `-E`, and consecutive modifiers (`%{+Q+E}`) without comma separators; works on `log-format-sd` lines.
- `-m` and `-M` ACL flags no longer share hover text — case-sensitive matching in ACL definitions and inline `{ … }` conditions.
- Sample-fetch hover no longer triggers on `-`-prefixed tokens inside expressions.

## 0.11.0

- **Log-format support** — completion, hover, and diagnostics for `log-format`, `error-log-format`, `unique-id-format`, `set-var-fmt`, and embedded format strings (aliases, `{+flags}`, unknown alias/flag checks).
- **Unused symbol hints** (opt-in via `haproxy.diagnostics.unusedSymbols`) — fade ACLs, servers, and unreferenced section blocks; configurable with `haproxy.diagnostics.unusedSymbols.sections`.
- **Go to Definition / Find References** extended to cache, resolvers, peers, userlist, filters, and ACL names inside inline `{ … }` conditions.
- Hover and completion show **Examples** from the manual where available.
- Hover for sample fetches and ACL match methods inside inline `{ … }` conditions.
- Refreshed keyword data for all supported versions (2.6-3.4).

## 0.10.4

- **Line-isolated syntax highlighting** — `%[…]`, `{…}`, `(...)`, `[…]`, and quoted strings no longer leak grammar state to following lines when a delimiter is missing on the same line. Fixes broken highlighting on the rest of a file after a malformed sample expression or ACL block.
- **Delimiter diagnostics** — reports missing or unexpected `()`, `[]`, `{}`, and quotes on each line (e.g. `missing closing ']'` on `%[req.hdr(host)`), with squiggles on the opening delimiter.
- Regenerated TextMate grammars for all supported versions (2.6–3.4) from `haproxy-schema`, including the line-isolation end-of-line recovery rules.

## 0.10.3

- No user-facing changes.

## 0.10.2

- ACL flag hover (`-f`, `-i`, `-m`, `-n`, `-u`, `-M`) — case-sensitive matching; `-m` and `-M` no longer share the same documentation.
- `-M` ACL flag added to schemas for all supported versions.
- Sample fetches inside inline ACL conditions (e.g. `{ req.hdr(Host) -m found }`) are syntax-highlighted correctly.

## 0.10.1

- Richer hover for `http-request`, `http-response`, and `tcp-request` actions — fills in previously missing or truncated manual text (e.g. `set-path`, `track-sc1`, `deny`, `sc-inc-gpc1`, `set-var-fmt`, `wait-for-body`).
- `balance` hover documents all load-balancing algorithms and their options (roundrobin, leastconn, hash, uri, url_param, random, etc.).
- `http-request normalize-uri` sub-variants (`fragment-strip`, `path-strip-dotdot`, etc.) recognized in diagnostics, hover, and syntax highlighting.
- `track-sc1`/`track-sc2` and `expect-netscaler-cip` rule actions added to schema validation and syntax highlighting.
- Refreshed keyword data for all supported versions (2.6–3.4) — restores truncated descriptions for directives such as `compression`, `accepted_payload_size`, and `bind`.

## 0.10.0

- Context-aware completion on `bind` and `server` lines — suggests line options after the address (including comma-separated bind lists) and sub-option values (e.g. `interface`, `usesrc` after `source`).
- `bind`/`server` diagnostics and hover start after all leading addresses on multi-address `bind` lines.
- Hover and completion for section-specific `bind` variants in `peers` and `log-forward` sections.
- `healthcheck` recognized as its own section; healthcheck directives no longer treated as belonging to `program`.
- `bind` supports Unix socket path forms (`bind /<path>`) in schemas and documentation.
- Updated keyword data for 3.4 (healthcheck section, bind signatures).

## 0.9.0

- Richer hover for `bind` and `server` line options — all documented forms, nested sub-options (e.g. `interface` under `source`), and ASCII tables rendered as readable markdown tables.
- Hover for directive arguments shows alias forms (e.g. `random` / `random(<draws>)`) and keyworded parameters extracted from the manual (e.g. `meth` on `http-check send`).
- Validation for nested `bind`/`server`/`default-server` options — understands sub-option arguments and reports missing values (e.g. `source … interface` without an interface name).
- `balance` accepts parenthesized algorithm forms such as `random(5)` and `url_param`.
- Refreshed keyword data and grammars for all supported versions (2.6-3.4).

## 0.8.4

- **Go to Definition** and **Find All References** for ACL names in compound `if`/`unless` conditions — supports `&&`, `||`, and negation (`!acl_name`).

## 0.8.3

- Section-aware documentation for keywords that differ by context (`bind`, `log`, `server`, `description`, and many others) — hover, completion, and argument checks now match the current section instead of merging every manual chapter into one entry.
- Hover shows the section-specific signature and doc link (e.g. `bind` in a frontend vs. peers vs. log-forward section).
- Refreshed keyword data and grammars for all supported versions (2.6-3.4).
- Fewer false missing-argument warnings on directives with multiple optional signatures.

## 0.8.2

- Faster diagnostics and completion on large configs — per-line directive lookups are memoized and schema-derived keyword sets are cached.
- Section outline and folding built in a single pass for quicker updates on configs with many sections.
- Clear error notification when schema or language data fails to load, instead of silently disabling features.
- Pending diagnostics cancelled when a document is closed or the extension deactivates.
- `#` comments highlighted only at the start of a line — inline `#` in values (URLs, headers, etc.) is no longer mis-styled as a comment.

## 0.8.1

- Refreshed keyword data and grammars for all supported versions (2.6-3.4).
- Warnings for deprecated sample fetches and converters in ACL criteria and inline expressions (e.g. `hdr_cnt()`).
- Hover documentation for sample fetches inside ACL criteria and `{ }` expressions; prefers fetch docs over bare ACL criterion entries.
- Improved argument validation for optional keyword/value groups — `log` with `ring@`, `len`, and `format`; fewer false positives on multi-signature directives like `bind`.
- `bind` — validates each comma-separated address separately.
- `log-profile` section recognized; `tcp-request inspect-delay` no longer flagged as unknown.

## 0.8.0

- Refreshed keyword data for all supported versions (2.6-3.4): improved hover text, argument validation, and completion.
- `balance url_param` — variant-specific argument checks and enum suggestions (no longer mixed with other balance algorithms).
- `http-send-name-header` — flags `host` as an invalid value (3.4+).

## 0.7.3

- No user-facing changes.

## 0.7.2

- Faster startup: schema and grammar load asynchronously instead of blocking activation.
- Broader bind and server parameter coverage in completion, diagnostics, and highlighting.

## 0.7.1

- Mode-aware diagnostics flag directives and options used in the wrong tcp/http context.
- Hover shows valid modes for mode-scoped keywords and options.
- Validation for modifier-prefixed directives (`no-`, etc.) and conditional tokens.
- Improved argument checks (missing/extra arguments, options-with-value shapes).

## 0.6.1

- **Go to Definition** and **Find All References** for backends, ACLs, servers, defaults profiles, filters, and related symbols.
- **Format Document** with configurable indentation and optional blank lines between sections.
- Section outline and code folding.
- HAProxy **2.6** and **2.8** support.
- Warnings for deprecated directives and rule actions (configurable; respects `expose-deprecated-directives`).
- Improved context-aware completion and enum value suggestions.

## 0.5.0

- Support for `.if` / `.elif` / `.else` / `.endif` conditional blocks in hover and diagnostics.
- Hover links to the official HAProxy documentation.
- Diagnostics for ACL-only criteria misused in expressions and unknown `use-service` targets.
- MPTCP address prefix validation.
- Refreshed keyword data for 3.0, 3.2, and 3.4.

## 0.4.2

- HAProxy **3.4** support.
- Status bar version picker and **HAProxy: Select HAProxy Version** command.
- Settings to enable/disable diagnostics, adjust debounce delay, and skip very large files.
- Improved argument and expression diagnostics; better tokenization of long lines.
- Renamed extension to **HAProxy Language Support**.

## 0.4.0

- Initial release: syntax highlighting, context-aware completion, hover documentation, and schema-based diagnostics for HAProxy **3.0** and **3.2**.
