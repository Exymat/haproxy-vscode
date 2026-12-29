# Editing HAProxy configurations

[Try completion](#completion) · [Inspect options](#hover-documentation) · [Log formats](#log-formats) · [Formatting](#formatting) · [Language detection](#language-detection)

## Completion

Open an empty folder and save this example as `haproxy.cfg`. Try adding a second server with a different health check threshold. The steps use **3.2 Community**. [No HAProxy version in the status bar?](#language-detection)

```haproxy
defaults
    mode http
    timeout connect 5s
    timeout client 30s
    timeout server 30s

listen api
    bind :8080
    default-server inter 3s fall 2 rise 3
    server api1 127.0.0.1:8081 check
```

Use the Command Palette to run **Trigger Parameter Hints** and **Trigger Suggest** as you type.

1. Below `server api1`, type `server api2` followed by a space. Run **Trigger Parameter Hints**. The [signature](images/signature-help.png) highlights the address and shows where the port goes.
2. Type `127.0.0.1:8082` followed by a space and run **Trigger Suggest**. Pick `check` from the server parameters.
3. Append `fall 4` to override the failure threshold for just this server. Your new line should look like this.

```haproxy
    server api2 127.0.0.1:8082 check fall 4
```

Try **Trigger Suggest** after `timeout` on an indented line in `defaults`. At the left margin, `fron` suggests a [section header](images/partial-section-completion.png). Undo these partial lines before continuing.

![Timeout suggestions inside defaults include client, connect, server and queue](images/completion-directives.png)

### What determines the suggestions?

The selected release supplies keywords and argument choices. The surrounding section, earlier arguments and names in your files narrow the list.

- **Rules.** After `http-request`, choose an action. Inside `%[`, look for a sample fetch. After a fetch and a comma, look for a converter.
- **Names.** After `use_backend`, choose an [indexed backend](workspaces.md#follow-a-routing-rule). After `if`, look for a local ACL or a predefined one such as `TRUE`. A missing backend and a missing ACL have [different scopes](diagnostics.md#missing-or-unused-names).
- **Paths.** Browse for files at a path argument such as `lua-load`, `errorfile` or `bind … crt`.

## Hover documentation

In the example above, hover over [`default-server`](images/hover-documentation.png) for the full directive signature, allowed sections and an example. Now hover over `fall` on the new server line. Four consecutive failed checks mark `api2` down. The first server still inherits the threshold of two.

![Hovering over fall on a server line explains the failure threshold](images/bind-server-hover-2.png)

On a long line, point directly at an option such as [`ssl-min-ver`](images/bind-server-hover-1.png) or a nested parameter such as `source … interface`. Follow **HAProxy documentation** in the hover to read the manual entry when a link is available.

## Log formats

Add this line under `defaults`, above `listen api`. You can inspect the format without setting up a log destination.

```haproxy
    log-format "%{+Q}o %ci:%cp [%t] %r %ST %B"
```

Hover over `%t` to check which timestamp the log records. Hover over [`+Q`](images/log-format1.png) to check what gets quoted. Try **Trigger Suggest** after a new `%` inside the quotes. Unknown aliases and flags get underlined.

![The %t hover identifies the local accept date and its precision](images/log-format-2.png)

### Reuse a generated request ID

Format strings can also contain sample expressions. Add these two rules under `listen api`, just below `bind`.

```haproxy
    http-request set-var-fmt(txn.id) "%[uuid()]"
    http-request set-header X-Request-ID %[var(txn.id)]
```

1. Hover over [`uuid`](images/log-format-3.png) to inspect the available UUID versions.
2. In the second rule, delete just `id` and trigger suggestions after `txn.`. Choose the variable assigned by the first rule.
3. Run **Go to Definition** on `txn.id` to return to the assignment. Compare [runtime and environment variables](workspaces.md#other-names-you-can-follow).

Alias and flag completion also works in `error-log-format`, `unique-id-format` and `log-format-sd`.

## Formatting

Use **Format Selection** for an indentation-only edit that keeps spacing within the selected lines. Use **Format Document** to align section headers, indent directives and collapse repeated blank lines throughout the file. Quoted strings and comments are preserved.

![Format Document aligns headers and indents directives in a misaligned configuration](images/format-document.gif)

Try the [unformatted example](fixtures/format-before.cfg) in a scratch file. The defaults are four spaces, a blank line between sections and LF line endings. To avoid a file-wide line ending change, [set the formatter to preserve line endings](settings.md#formatting) first.

## Language detection

**No HAProxy version in the status bar?** Run **Change Language Mode** and choose **HAProxy**. For fragments or nonstandard file names, [add a file association](settings.md#file-associations).

The extension checks Plain Text and Properties files because many applications use `.cfg`. A section header such as `frontend`, `backend` or `http-errors` can identify a config on its own. Common headers such as `global`, `defaults`, `listen`, `peers` and `resolvers` need a recognizable directive such as `daemon`, `mode http` or `bind` later in the file.

Detection skips a leading byte-order mark, comments and preambles such as `.if` or `.diag`. If you switch back to Plain Text, that choice lasts while the editor stays open.

**Colors differ from the [highlighting example](images/syntax-highlight.png)?** Your theme controls the colors. The grammar uses the selected release's keywords. Semantic highlighting distinguishes names such as ACLs, servers and variables and depends on the [symbol index](settings.md#diagnostics-and-symbols).

---

[Overview](../README.md) · [Split configurations](workspaces.md) · [Diagnostics](diagnostics.md) · [Settings](settings.md)
