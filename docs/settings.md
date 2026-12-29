# HAProxy settings and commands

[Release](#version-and-edition) · [File associations](#file-associations) · [Diagnostics and symbols](#diagnostics-and-symbols) · [Workspace index](#workspace-index) · [Formatting](#formatting) · [Commands](#commands)

Search Settings for `@ext:Exymat.haproxy-config` or search by setting name. The lists show the **default values**. Merge the examples into `.vscode/settings.json` to share them in a single-folder project.

## Version and edition

Click the [HAProxy version in the status bar](images/status-bar.png) while a config is active. The picker saves the choice for that file's workspace folder. Outside a folder, it uses workspace settings if a workspace is open, otherwise user settings.

![The version picker offers Community and Enterprise releases](images/version-select.png)

- `"haproxy.version": "3.2"` — Choose `"2.6"`, `"2.8"`, `"3.0"`, `"3.2"`, `"3.4"` or an installed extra version.
- `"haproxy.edition": "community"` — Choose `"community"` or `"hapee"`.

For **Enterprise 3.4r1** throughout the folder, choose **3.4 HAPEE** or use these settings. The version field takes the base release.

```json
{
  "haproxy.version": "3.4",
  "haproxy.edition": "hapee"
}
```

**Unexpected release?** Hover over the version button. A [file association](#file-associations) can pin a different release. An unavailable configured version falls back to 3.2. If Enterprise data is unavailable for a release, the editor uses its Community data.

[HAProxy Extra Versions](https://marketplace.visualstudio.com/items?itemName=Exymat.haproxy-extra-versions) adds [more releases](https://github.com/Exymat/haproxy-extra-versions) to the picker. Enterprise support covers the core manual and selected [optional modules](../CONTRIBUTING.md#language-data).

## File associations

Use `haproxy` to follow the folder's release. A versioned language ID pins **both** release and edition. This example leaves unrelated `.cfg` files alone.

```json
{
  "haproxy.version": "3.2",
  "haproxy.edition": "community",
  "files.associations": {
    "**/haproxy/*.cfg": "haproxy",
    "**/next/*.cfg": "haproxy-3.4",
    "**/prod/*.cfg": "haproxy-3.4r1"
  }
}
```

Open a file in each directory and check the status bar.

- `haproxy/main.cfg` follows the picker, initially **3.2 Community**.
- `next/main.cfg` stays on **3.4 Community**.
- `prod/main.cfg` stays on **3.4 Enterprise**. The `r1` suffix selects HAPEE.

To change a pin, edit its association. To remove it while keeping HAProxy mode, change the language ID to `haproxy`. The longest matching pattern wins, with later entries breaking ties.

**Different releases still share a folder index.** To isolate deployments or include extensionless files in navigation, [configure workspace discovery](workspaces.md#choose-which-files-belong-together).

## Diagnostics and symbols

**HAProxy diagnostics capped** and **HAProxy symbols capped** are separate warnings. Click the warning to open the corresponding setting. A 5,000-line file needs both limits raised to get both sets of features.

```json
{
  "haproxy.diagnostics.maxLines": 6000,
  "haproxy.symbols.maxLines": 6000
}
```

Both settings have a minimum of 100 lines. Check editing speed after raising them.

- `"haproxy.diagnostics.maxLines": 4000` — Skip diagnostics and signature help above this size.
- `"haproxy.symbols.maxLines": 4000` — Skip symbol indexing for this file, limiting navigation, rename, previews and name completion.

### Diagnostic settings

- `"haproxy.diagnostics.enabled": true` — Run schema checks.
- `"haproxy.diagnostics.debounceMs": 500` — Wait 100–5,000 ms after edits before checking.
- `"haproxy.diagnostics.deprecatedWarnings": true` — Warn about deprecated directives and actions unless `global` contains `expose-deprecated-directives`.
- `"haproxy.diagnostics.unusedSymbols": true` — Fade unused ACLs, assignments and sections. Warn about missing binds.
- `"haproxy.diagnostics.missingReferences": true` — Warn about unresolved names.

For a single exception, [suppress a diagnostic on one line](diagnostics.md#suppress-one-diagnostic).

## Workspace index

Search Settings for `haproxy.workspaceSymbols`. Start with [the folder and file patterns](workspaces.md#include-extensionless-files) if too many or too few files are indexed.

- `"haproxy.workspaceSymbols.enabled": true` — Enable cross-file indexing.
- `"haproxy.workspaceSymbols.roots": []` — Search the whole folder or supply relative directories.
- `"haproxy.workspaceSymbols.include": ["**/*.cfg"]` — Discover files matching these globs.
- `haproxy.workspaceSymbols.exclude` — Omit files matching the [default patterns or your own list](#exclude-backups).
- `"haproxy.workspaceSymbols.debounceMs": 750` — Wait 100–10,000 ms before rebuilding.

### Exclude backups

Setting `exclude` replaces its default list. To also ignore a `backup` directory, keep the existing exclusions and append your pattern.

```json
{
  "haproxy.workspaceSymbols.exclude": [
    "**/.git/**",
    "**/node_modules/**",
    "**/dist/**",
    "**/out/**",
    "**/vendor/**",
    "**/backup/**"
  ]
}
```

### Index limits

**HAProxy index capped** means the folder exceeded a total limit and cross-file features are unavailable. A file that exceeds an individual limit is skipped and can [block rename](workspaces.md#if-a-definition-is-missing). Setting any one of these five limits to `0` removes only that limit.

- `"haproxy.workspaceSymbols.maxFiles": 500` — Files per folder.
- `"haproxy.workspaceSymbols.maxTotalLines": 200000` — Lines per folder.
- `"haproxy.workspaceSymbols.maxTotalBytes": 52428800` — 50 MiB per folder.
- `"haproxy.workspaceSymbols.maxFileBytes": 2097152` — 2 MiB per file.
- `"haproxy.workspaceSymbols.maxLineBytes": 65536` — 64 KiB per line.

## Formatting

To indent with two spaces and keep existing line endings on [Format Document](editing.md#formatting), use these settings or the [formatting controls](images/settings.png).

```json
{
  "haproxy.format.indent": "spaces-2",
  "haproxy.format.lineEnding": "preserve"
}
```

- `"haproxy.format.enabled": true` — Enable document and selection formatting.
- `"haproxy.format.indent": "spaces-4"` — Choose `"spaces-4"`, `"spaces-2"` or `"tab"`.
- `"haproxy.format.insertBlankLineBetweenSections": true` — Insert a blank line before a new section.
- `"haproxy.format.lineEnding": "lf"` — Choose `"lf"`, `"crlf"` or `"preserve"`.

## Commands

In the Command Palette, search for `HAProxy`.

- **HAProxy: Select HAProxy Version and Edition** opens the picker or explains how to change a pinned file.
- **HAProxy: Show Workspace Index Status** reports the active folder, indexed file count, filters and fallback reason.
- **HAProxy: Open Workspace Symbol Settings** opens Settings at `haproxy.workspaceSymbols.maxFiles`.

---

[Overview](../README.md) · [Editing](editing.md) · [Split configurations](workspaces.md) · [Diagnostics](diagnostics.md)
