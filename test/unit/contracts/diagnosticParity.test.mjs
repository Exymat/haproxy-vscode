import { expect, it, vi } from "vitest";

import {
  compareDiagnostics,
  matchesVersion,
  parseCheckOutput,
} from "../../../scripts/lib/diagnostic-parity.mjs";

const error = (line) => ({ line, error: true });
const alert = (n) => "[ALERT] config : parsing [test.cfg:" + n + "] : invalid";
const failed = (n) => ({ ok: false, raw: alert(n) });

it("requires a matching major and minor release", () => {
  expect(matchesVersion("HAProxy version 3.2.26-abc", "3.2")).toBe(true);
  expect(matchesVersion("HAProxy version 3.6-dev2", "3.6-dev")).toBe(true);
  expect(matchesVersion("HAProxy version 3.20.1", "3.2")).toBe(false);
  expect(matchesVersion("unknown", "3.2")).toBe(false);
});

it("keeps warning locations distinct from errors and duplicate declaration sites", () => {
  const raw = [
    "[WARNING] parsing [test.cfg:3] : warning",
    "[ALERT] parsing [test.cfg:8] : another server named 's' was already defined at line 7",
    "[ALERT] config : [test.cfg:10] : 'server b/s' : invalid port",
  ].join("\n");
  const parsed = parseCheckOutput(raw);
  expect([...parsed.warnings]).toEqual([3]);
  expect([...parsed.errors]).toEqual([8, 7, 10]);
  expect([...parsed.rejected]).toEqual([8, 10]);
});

it("matches unnumbered warnings by section and code even on success", () => {
  const raw = [
    "[WARNING] config : missing timeouts for frontend 'web'.",
    "[WARNING] Removing incomplete section 'peers Cluster' (no peer named 'host').",
    "[WARNING] backend 'b' uses tcp-check rules without 'option tcp-check', so the rules are ignored.",
  ].join("\n");
  const other = {
    line: 8,
    code: "missing-timeout",
    message: "frontend 'other' has no timeout client.",
  };
  const diagnostics = [
    { line: 1, code: "missing-timeout", message: "frontend 'web' has no timeout client." },
    { line: 3, code: "incomplete-peers", message: "Incomplete section 'peers Cluster'." },
    {
      line: 5,
      code: "unused-tcp-check",
      message:
        "backend 'b' uses tcp-check rules without 'option tcp-check', so the rules are ignored.",
    },
    other,
    error(1),
  ];
  const result = compareDiagnostics("", { ok: true, raw }, diagnostics, vi.fn());
  expect(result.unmatched).toEqual([other, error(1)]);
});

it("rechecks blocked errors without changing source line numbers or excusing false positives", () => {
  const recheck = vi.fn().mockReturnValueOnce(failed(2)).mockReturnValueOnce({ ok: true, raw: "" });
  const result = compareDiagnostics(
    "first\nsecond\nvalid\n",
    failed(1),
    [error(1), error(2), error(3)],
    recheck,
  );
  expect(recheck.mock.calls).toEqual([["\nsecond\nvalid\n"], ["\n\nvalid\n"]]);
  expect(result.checks[0].confirmedLines).toEqual([2]);
  expect(result.unmatched).toEqual([error(3)]);
});

it("stops on repeated errors and propagates runtime failures", () => {
  const recheck = vi.fn().mockReturnValue(failed(1));
  expect(compareDiagnostics("x\ny", failed(1), [error(2)], recheck).unmatched).toEqual([error(2)]);
  expect(recheck).toHaveBeenCalledTimes(1);
  const failure = { failed: true, raw: "runtime failed" };
  expect(compareDiagnostics("x\ny", failed(1), [error(2)], () => failure).failure).toEqual(failure);
});

it("does not match an editor error to a runtime warning on the same line", () => {
  const initial = { ok: true, raw: "[WARNING] parsing [test.cfg:2] : warning" };
  expect(compareDiagnostics("x\ny", initial, [error(2)], vi.fn()).unmatched).toEqual([error(2)]);
});
