/** Keep error locations separate from warnings, even when -c returns success. */
export function parseCheckOutput(raw) {
  const errors = new Set();
  const warnings = new Set();
  const warningMessages = [];
  const rejected = new Set();
  for (const line of raw.split(/\r?\n/)) {
    const warning = /\[WARNING\]/i.test(line);
    if (!warning && !/\[ALERT\]/i.test(line)) continue;
    const location = /\[[^\]]+:(\d+)\]/.exec(line);
    if (warning) {
      warningMessages.push(line);
      if (location) warnings.add(Number(location[1]));
      continue;
    }
    if (!location) continue;
    const n = Number(location[1]);
    errors.add(n);
    // Server option errors can omit the "parsing" prefix.
    if (/parsing \[|\] : 'server /.test(line)) rejected.add(n);
    const previous = /another server named .*? already defined at line (\d+)/i.exec(line);
    if (previous) errors.add(Number(previous[1]));
  }
  return { errors, warnings, warningMessages, rejected };
}

// Some HAProxy warnings identify the section instead of the source line.
function matchesWarning(diagnostic, messages) {
  const { code, message } = diagnostic;
  if (code === "missing-timeout") {
    const section = /^((?:frontend|backend|listen) '[^']+') has no /.exec(message);
    return section && messages.some((line) => line.includes("missing timeouts for " + section[1]));
  }
  if (code === "incomplete-peers") {
    const section = /^Incomplete (section 'peers [^']+')/.exec(message);
    return section && messages.some((line) => line.includes("incomplete " + section[1]));
  }
  if (code === "unused-tcp-check" || code === "unused-http-check") {
    return messages.some((line) => line.includes(message));
  }
  return false;
}

export function compareDiagnostics(content, initial, diagnostics, recheck) {
  const lines = content.split("\n");
  const checks = [];
  const confirmed = new Set();
  const omitted = new Set();
  let current = initial;
  // A fatal parse error can prevent HAProxy from reaching subsequent statements
  // or section validation. Only retry actual parser rejections, keeping line numbers.
  for (let pass = 0; ; pass++) {
    const { errors, warnings, warningMessages, rejected } = parseCheckOutput(current.raw);
    const matched = [];
    for (const d of diagnostics) {
      if (
        d.error ? errors.has(d.line) : warnings.has(d.line) || matchesWarning(d, warningMessages)
      ) {
        if (!confirmed.has(d)) matched.push(d.line);
        confirmed.add(d);
      }
    }
    if (pass > 0) {
      checks.push({
        omittedLines: [...omitted],
        errorLines: [...errors],
        warningLines: [...warnings],
        confirmedLines: [...new Set(matched)],
        ok: current.ok,
      });
    }
    if (current.ok || pass >= 8 || confirmed.size === diagnostics.length) break;
    const before = omitted.size;
    for (const n of rejected) {
      if (n > 0 && n <= lines.length && lines[n - 1].trim()) {
        omitted.add(n);
        lines[n - 1] = "";
      }
    }
    if (before === omitted.size) break;
    current = recheck(lines.join("\n"));
    if (current.failed) return { checks, failure: current };
  }
  return { checks, unmatched: diagnostics.filter((d) => !confirmed.has(d)) };
}

export function matchesVersion(output, version) {
  const found = /HAProxy version (\d+\.\d+)(?=[.-])/.exec(output);
  return found?.[1] === version.replace(/-dev$/, "");
}
