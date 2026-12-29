# HAProxy Language Support

Edit **HAProxy Community and Enterprise** configurations in VS Code. Follow backend references across files, catch unreachable rules and get completions for the release you deploy.

[Marketplace](https://marketplace.visualstudio.com/items?itemName=Exymat.haproxy-config) · [Open VSX](https://open-vsx.org/extension/Exymat/haproxy-config) · [Settings](docs/settings.md) · [Changelog](CHANGELOG.md)

Where do requests for `/api/` go? Hover over `api_pool` in the frontend to see the servers defined in another file. Choose **Peek Definition** to edit the backend in place.

![The api_pool hover shows roundrobin, two servers and a Peek Definition link](docs/images/backend-preview.png)

## Get started

1. Install **HAProxy Language Support** by Exymat in VS Code 1.128 or later. Editing works offline without a local HAProxy or Python installation.
2. Open the **folder** containing your `.cfg` files, then open a config. If VS Code doesn't detect HAProxy, run **Change Language Mode** and choose **HAProxy**.
3. Click the **HAProxy version** beside the stacked squares in the status bar to choose your release and edition. The default is **3.2 Community**.

![The HAProxy 3.2 status bar button opens the version and edition picker](docs/images/status-bar.png)

## Check an upgrade before deploying

An indexed configuration with both `frontend web` and `backend web` triggers a **warning on 3.2** because the names match. Switch to **3.4** and the same conflict becomes an **error**. Syntax highlighting, suggestions and hover documentation also update without reloading VS Code.

The extension includes **Community 2.6, 2.8, 3.0, 3.2 and 3.4** and the corresponding **Enterprise (HAPEE) r1** releases. [HAProxy Extra Versions](https://marketplace.visualstudio.com/items?itemName=Exymat.haproxy-extra-versions) adds more releases to the same picker.

Managing several releases? Choose a default per folder or [pin individual files](docs/settings.md#file-associations) with `files.associations`. For example, `"**/prod/*.cfg": "haproxy-3.4r1"` selects Enterprise 3.4r1 for production files.

## Catch routing mistakes

The first `use_backend` below sends every request to `shop`. The warning on `api_pool` links back to the rule that always matches.

![A warning on use_backend api_pool points to the unconditional use_backend shop on line 4](docs/images/unreachable-rule.png)

To route API requests separately, replace the two rules with a path check and a fallback.

```haproxy
    acl is_api path_beg /api/
    use_backend api_pool if is_api
    default_backend shop
```

The editor also flags directives in the wrong section or mode, missing backends, unused ACLs and broken sample expressions. Open **Quick Fix** on an underline to see available edits, such as creating a missing backend or inserting a closing bracket.

The editor uses bundled schemas. Before deploying, run `haproxy -c` or `hapee-lb -c` on the full configuration with your target binary.

## Complete directives and arguments

Try writing the routing rule above. After `use_backend`, completion lists backends from indexed files. After `use_backend api_pool if`, it suggests ACLs in the current section. Inside a sample expression, it suggests fetches and converters.

After `server api1`, **signature help** highlights the address and shows where the optional port goes.

![Signature help highlights the server address and shows the optional port and parameters](docs/images/signature-help.png)

## Look up options and log fields

Hover over `default-server` for its syntax, an example and the sections and modes that accept it. Follow the link to the HAProxy manual for the full entry. On a long `server` line, hover over `fall` to check how many consecutive health checks must fail before HAProxy marks the server down.

![The default-server hover shows a health check example, valid sections and modes, and a link to the HAProxy manual](docs/images/hover-documentation.png)

**Log formats** get completion and diagnostics inside the quotes. In `log-format "%ci:%cp [%t] %r %ST"`, hovering over `%t` explains that it records the local time the connection was accepted. You can also inspect quoting flags such as `+Q` and sample expressions such as `%[uuid()]` inside `set-var-fmt`.

## Navigate and rename across files

Run **Find All References** on `api_pool` to see the definition in `backends.cfg` and the routing rule in `navigation.cfg`. **Rename Symbol** (F2) checks for name collisions and updates both files. Renaming the `is_api` ACL changes only its definition and uses within that frontend.

![The References view lists the api_pool definition and use in two separate files](docs/images/febe-findreferences.png)

The extension indexes matching `.cfg` files together in each workspace folder. If independent deployments reuse the same backend names, open them as separate workspace folders. Run **HAProxy: Show Workspace Index Status** to check which folder and patterns are active.

## Work with long configurations

- Hover over a section header to trace **inherited timeouts and mode** back to their declarations in `defaults`, even in another indexed file.
- Jump to a proxy in **Outline**, fold its body or use **Go to Definition** on a reference.
- Run **Format Document** or **Format Selection** to align headers and indent directives while preserving comments and quoted strings.

## Guides and support

[Editing and formatting](docs/editing.md) · [Diagnostics and Quick Fixes](docs/diagnostics.md) · [Split configurations](docs/workspaces.md) · [Settings and commands](docs/settings.md)

[Report a bug](https://github.com/Exymat/haproxy-vscode/issues/new?template=bug.yml) with a minimal, redacted example. For vulnerabilities, follow the [security policy](SECURITY.md).

[Contributing](CONTRIBUTING.md) · [MIT license](LICENSE) · [Data credits](NOTICE)
