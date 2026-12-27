/** Enforces numeric limits that HAProxy checks but the schemas do not encode. */

import * as vscode from "vscode";

import { makeError } from "../diagnosticUtils";
import { versionInRange } from "../haproxyVersion";
import { legacyApplies, supportsFeature } from "./compatibility";
import { ParsedLine } from "../../parser";
import { HaproxySchema } from "../../schema/types";
import type { LineVersionedRule } from "./types";

export const VALUE_CAP_CODE = "invalid-value";

function stickCountersMessage(value: number, version: string): string | null {
  if (!supportsFeature(version, "stick-counters-cap")) {
    return value < 0 ? `'tune.stick-counters' may not be negative (was ${value}).` : null;
  }
  // HAProxy's own message says 1 to 100, but it accepts 0, which disables the counters.
  return value < 0 || value > 100
    ? `'tune.stick-counters' must be between 0 and 100 (was ${value}).`
    : null;
}

function maxPollEventsMessage(value: number, version: string): string | null {
  const capped =
    supportsFeature(version, "maxpollevents-cap") ||
    legacyApplies(version, "maxpollevents-cap-backport");
  return capped && value > 1000000
    ? "'tune.maxpollevents' expects an integer value lower than or equal to 1000000."
    : null;
}

const VALUE_CHECKS: ReadonlyMap<string, (value: number, version: string) => string | null> =
  new Map([
    ["tune.stick-counters", stickCountersMessage],
    ["tune.maxpollevents", maxPollEventsMessage],
  ]);

export function valueCapDiagnostics(line: ParsedLine, schema: HaproxySchema): vscode.Diagnostic[] {
  if (!versionInRange(schema.version, valueCapsRule.appliesTo) || line.tokens.length === 0) {
    return [];
  }
  const check = VALUE_CHECKS.get(line.tokens[0].text.toLowerCase());
  if (!check || line.tokens.length < 2 || !/^-?\d+$/.test(line.tokens[1].text)) {
    return [];
  }
  const message = check(Number(line.tokens[1].text), schema.version);
  return message ? [makeError(line, 1, message, VALUE_CAP_CODE)] : [];
}

export const valueCapsRule: LineVersionedRule = {
  id: "value-caps",
  codes: [VALUE_CAP_CODE],
  appliesTo: { from: "2.8" },
  scopes: ["line"],
  run: (ctx, line) => valueCapDiagnostics(line, ctx.schema),
};
