# Working with split configurations

[Set up a folder](#choose-which-files-belong-together) · [Try a rename](#follow-a-routing-rule) · [Trace defaults](#trace-inherited-settings) · [Troubleshoot the index](#if-a-definition-is-missing)

## Choose which files belong together

**Open one VS Code workspace folder per deployment.** The extension indexes matching HAProxy files together within each folder. If staging and production both define `backend api`, add them as separate workspace folders. Listing both directories in `haproxy.workspaceSymbols.roots` still puts them in the same index.

By default, the extension looks for `**/*.cfg`. If that's all you need, [try the two-file example](#follow-a-routing-rule).

### Include extensionless files

Suppose your deployment uses `etc/haproxy/main.cfg` and `haproxy.d/backends/api`. Merge these keys into `.vscode/settings.json` in a single-folder workspace.

```json
{
  "files.associations": {
    "**/haproxy.d/**/*": "haproxy"
  },
  "haproxy.workspaceSymbols.roots": ["etc/haproxy", "haproxy.d"],
  "haproxy.workspaceSymbols.include": ["**/*.cfg", "**/haproxy.d/**/*"]
}
```

- `files.associations` sets the [editor language](settings.md#file-associations) when you open a file.
- `roots` limits the search to these two directories. `include` selects files inside them, including unopened files. Use [`exclude`](settings.md#exclude-backups) to omit backups or generated copies.
- Open a config and run **HAProxy: Show Workspace Index Status**. Check the folder, filters, file count and fallback message.

The extension recognizes HAProxy sections in each file independently. It cannot infer `-f` load order, follow `include` directives or discover names created only at runtime by Lua. A fragment that continues a section from another file may have no usable definition.

## Follow a routing rule

Open a new empty folder with just the two files below. The certificate path is a placeholder for this editor exercise. Other [example files](fixtures) reuse these names, so keep them outside the folder.

**[navigation.cfg](fixtures/navigation.cfg)**

```haproxy
frontend public
    bind :443 ssl crt /etc/haproxy/site.pem
    mode http

    acl is_api path_beg /api/
    http-request set-header X-API 1 if is_api
    use_backend api_pool if is_api
```

**[backends.cfg](fixtures/backends.cfg)**

```haproxy
backend api_pool
    mode http
    balance roundrobin
    server api1 10.0.0.11:8080 check
    server api2 10.0.0.12:8080 check
```

1. Save both files. With default settings, **HAProxy: Show Workspace Index Status** should report **Indexed files: 2** once the index finishes building.
2. Hover over `api_pool` on the last line of `navigation.cfg`. The [preview](images/backend-preview.png) should show both servers. **Peek Definition** opens the backend inline. **Go to Definition** opens `backends.cfg`.
3. Run **Find All References** on `api_pool`. Expect [two locations in two files](images/febe-findreferences.png). Press **F2** (**Rename Symbol**) and enter `api_v2`. Check that the routing rule and backend header both changed.
4. Repeat the reference search on `is_api`. The ACL belongs to this frontend. Renaming it should affect exactly three places in `navigation.cfg` and leave `backends.cfg` alone.

![References for is_api include the ACL definition, the header rule and the backend rule in one frontend](images/acl-findreferences.png)

### Other names you can follow

- **Servers** resolve within their backend or listen section. Try **Go to Definition** on a `use-server` target.
- **Named sections** include defaults profiles, proxies, filters, caches, userlists, resolvers and peers. Use **Go to Symbol in Workspace** to find a name without starting from a reference.
- **Runtime variables** connect `set-var` and `set-var-fmt` assignments to `var(...)` and `unset-var(...)`. Try the [request ID example](editing.md#reuse-a-generated-request-id).
- **Environment variables** can have local declarations in `setenv` or `presetenv`. Follow `env(VAR)` or a double-quoted `"$VAR"` to the declaration. Values supplied by the process may have no jump target.

## Trace inherited settings

In a separate scratch folder, try a backend that inherits from two named defaults sections.

```haproxy
defaults base
    mode http
    timeout connect 5s

defaults web from base
    timeout server 30s

backend api from web
    timeout server 10s
```

Hover over the `backend` keyword. Follow the links for `mode http` and `timeout connect 5s` back to `base`. The local `10s` overrides `web`, so the inherited list omits `timeout server`. Delete the local line and hover again. You should now see `timeout server 30s` from `web`.

The same lookup works across indexed files. Without `from`, the extension looks for preceding local defaults. If none exist, it can use the last defaults section in a single candidate file. Multiple candidate files leave the source ambiguous.

In long files, jump between sections in **Outline** and fold the sections you have finished reading.

![A folded frontend with the full section list still visible in Outline](images/outline-folding.gif)

## If a definition is missing

Run **HAProxy: Show Workspace Index Status** from the file containing the reference. Before a cross-file rename, confirm that **Find All References** includes the files you expect.

- **Still building.** Wait for the refresh after your last edit and retry.
- **Too few files.** Check that both files belong to the same folder and match the active roots and patterns. A file can match the glob and still lack a recognizable HAProxy section.
- **Skipped eligible files.** An incomplete index blocks rename and pauses [some diagnostics](diagnostics.md#missing-or-unused-names). Check file readability, schema loading, [file and line byte limits](settings.md#index-limits) and [`haproxy.symbols.maxLines`](settings.md#diagnostics-and-symbols).
- **Index capped or disabled.** Navigation and rename use the current file. Search Settings for `haproxy.workspaceSymbols`. Enable indexing or narrow the search before raising [folder limits](settings.md#index-limits).
- **Complete index, unexpected references.** Check for a second deployment, fixture or backup with the same names. A rename can also be rejected if the new name is invalid or already taken in that scope.

---

[Overview](../README.md) · [Editing](editing.md) · [Diagnostics](diagnostics.md) · [Settings](settings.md)
