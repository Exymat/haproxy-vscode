# Diagnostics and Quick Fixes

Open **Problems** to see the diagnostic code and message. Select a message to jump to the line, then run **Quick Fix** to see the available edits. If a valid configuration suddenly shows many errors, check the [active release and edition](settings.md#version-and-edition) first.

[Broken expression](#broken-expressions) · [Section or mode](#wrong-section-or-mode) · [Upgrade warnings](#unknown-or-deprecated-keywords) · [Missing or unused names](#missing-or-unused-names) · [Rule order](#rule-order) · [Duplicates](#duplicate-names) · [False positives](#suppress-one-diagnostic)

## Broken expressions

Try this incomplete rule in a scratch file. The value ends with `%[req.hdr(host)`. The `)` closes the fetch, leaving the `[` unmatched.

```haproxy
frontend public
    bind :80
    mode http
    http-request set-header X-Host %[req.hdr(host)
```

![The delimiter-unclosed diagnostic points to the opening bracket in the header expression](images/delimiter-diagnostic.png)

For `delimiter-unclosed`, put the cursor on the opening bracket and choose **Quick Fix → Insert missing ']'**. Check that the value now reads `%[req.hdr(host)]`. Recheck **Problems** before changing any fetches or arguments on the line. An unmatched quote or bracket can change how the rest of the line is read.

## Wrong section or mode

For `wrong-section`, hover over the directive to see where it's allowed. In [this example](fixtures/wrong-section.cfg), `daemon` is a process setting. Move it into `global` if you intend to run HAProxy as a daemon. Changing the frontend's mode won't help.

![The wrong-section message says daemon is allowed in global](images/diagnostics-wrong-section.png)

For `wrong-context` on an HTTP action in a TCP proxy, [trace the inherited mode](workspaces.md#trace-inherited-settings) first. **Change mode to http** affects how the entire proxy handles traffic. For TCP passthrough, look for a TCP rule that fits the intended behavior.

## Unknown or deprecated keywords

For `unknown-keyword` or `unknown-action`, check spelling suggestions under **Quick Fix**. If the spelling is correct, check whether you selected the right edition and whether the directive comes from an [optional module](../CONTRIBUTING.md#language-data).

To see an upgrade warning, open a copy of [deprecated.cfg](fixtures/deprecated.cfg) in a scratch folder. Select **3.2 Community**, then **3.4 Community**. With default settings, `master-worker` in `global` gains a `deprecated-keyword` warning on 3.4. Review the directive's documentation before removing it. A deprecation warning alone doesn't mean your configuration will fail to load.

## Missing or unused names

**Warnings disappeared across several files?** If the [workspace index](workspaces.md#if-a-definition-is-missing) skipped eligible files, the extension pauses missing-reference and unused-symbol checks to avoid reporting names it couldn't look up.

**A backend is missing.** For `missing-reference` on `default_backend api_pool`, try **Go to Definition** on `api_pool` and check the spelling. If the definition lives elsewhere, [check the workspace index](workspaces.md#if-a-definition-is-missing) before creating another one. If it really is new, **Create backend 'api_pool' stub** adds a section at the end of the current file. Replace the placeholder `127.0.0.1:8080` and check the mode.

**An ACL is missing.** Look for its declaration in the section containing the condition. Another frontend's `is_api` cannot satisfy this reference. A predefined ACL such as `HTTP_1.0` needs no local declaration.

**A variable has no definition.** Check the scope and spelling of a runtime variable such as `txn.id`. An [environment variable](workspaces.md#other-names-you-can-follow) may come from the process, so it can have no jump target without triggering `missing-reference`.

**A line or block is faded.** Run **Find All References** before removing an ACL, variable assignment or named section. In the example below, nothing uses `blocked` or routes to `old_api`. Servers can receive traffic without an explicit `use-server` rule.

![The blocked ACL and old_api backend are faded because neither has a reference](images/unused-symbols.png)

**A frontend has no entry point.** For `no-bind-entry-point`, check the frontend or listen section for a `bind`, `bind-process` or a bind inherited from defaults in the same file. Check the full deployment before removing the section.

## Rule order

### A later rule still runs first

In the [two-file example](workspaces.md#follow-a-routing-rule), reverse the last two rules in `navigation.cfg` to trigger `misplaced-rule`.

```haproxy
    use_backend api_pool if is_api
    http-request set-header X-API 1 if is_api
```

HAProxy runs the request action before backend selection. Choose **Move 'http-request' above 'use_backend'** to make the file reflect that order. The `if is_api` on the routing rule does **not** make the header rule conditional. Keep the condition on both lines if only API requests should get the header.

### A later rule never runs

For `unreachable-rule`, follow the link to the earlier rule that stops processing. In the [routing example](fixtures/unreachable-rule.cfg), `use_backend shop` matches every request. Moving another unconditional rule above it simply changes which backend gets all the traffic.

If `shop` should handle the remaining requests, [use a conditional route and a fallback](../README.md#catch-routing-mistakes). Before accepting a move or deletion, check which backend should receive both `/api/orders` and `/cart`.

## Duplicate names

- **`duplicate-section`** — Check for a second definition in [another indexed file](workspaces.md#choose-which-files-belong-together), including backups.
- **`duplicate-server`** — Check `server` and `server-template` names within the same backend or listen section.
- **`proxy-name-collision`** — Different proxy types can share a name by accident, for example `frontend web` and `backend web`. The extension warns on 3.1 and 3.2 and reports an error from 3.3. Review references to the affected proxy before renaming it.

## Suppress one diagnostic

Check the complete configuration with the binary and modules you deploy, using `haproxy -c` or `hapee-lb -c` with your usual configuration arguments. A selected schema may lack an optional module action. When a file loads Lua, unknown fetches and converters can appear as hints.

For a confirmed false positive, choose **Ignore HAProxy diagnostic 'unknown-action' on this line** from **Quick Fix**. For example, an action supplied by your module might look like this.

```haproxy
    http-request module-action # haproxy: ignore=unknown-action
```

Use the actual code from **Problems**. Separate multiple codes with commas, as in `# haproxy: ignore=unknown-action,unknown-keyword`. The next line is still checked.

To change an entire category, see [diagnostic settings](settings.md#diagnostics-and-symbols). To help fix a false positive, [report it](../CONTRIBUTING.md#report-a-problem) with the smallest redacted example that reproduces it.

---

[Overview](../README.md) · [Editing](editing.md) · [Split configurations](workspaces.md) · [Settings](settings.md)
