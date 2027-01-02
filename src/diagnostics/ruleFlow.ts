/** Classifies HAProxy rules and reports unreachable or misplaced lines. */

import { actionGrammar } from "../language/actionGrammar";
import * as vscode from "vscode";

import { diagnosticFacts, setDiagnosticFacts } from "./diagnosticFacts";
import { DIAG_SOURCE, makeDiagnostic } from "./diagnosticUtils";
import { legacyApplies } from "./versioned/compatibility";
import { conditionalStartIndex } from "../language/directiveUtils";
import { parseSectionHeader } from "../language/sectionUtils";
import { ParsedLine } from "../parser";
import {
  conditionalBranchInfoForDocument,
  isInactiveConditionalBranch,
} from "../parser/conditionalDirectives";
import { unquoteConfigToken } from "../parser/tokenUtils";
import { DefaultsInheritance } from "../parser/defaultsInheritance";
import { keywordGroupSet } from "../schema/keywords";
import { HaproxySchema } from "../schema/types";

export const UNREACHABLE_RULE_CODE = "unreachable-rule";
export const MISPLACED_RULE_CODE = "misplaced-rule";

const REQUEST_STAGE = {
  quic: 1,
  tcpConnection: 2,
  tcpSession: 3,
  tcpContent: 4,
  monitorFail: 5,
  httpRequest: 6,
  redirect: 7,
  useBackend: 8,
  useServer: 9,
  persist: 9,
} as const;

const RESPONSE_STAGE = {
  tcpResponse: 1,
  httpResponse: 2,
  httpAfterResponse: 3,
} as const;

type RulesetId =
  | "use_backend"
  | "default_backend"
  | "redirect"
  | "use-server"
  | "persist"
  | "http-request"
  | "http-response"
  | "http-after-response"
  | "stats-http-request"
  | "tcp-request-connection"
  | "tcp-request-session"
  | "tcp-request-content"
  | "tcp-response-content"
  | "quic-initial"
  | "monitor-fail"
  | "listen-server";

interface ClassifiedRule {
  line: ParsedLine;
  keyword: string;
  label: string;
  ruleset: RulesetId;
  action: string | null;
  afterDirective: number;
  requestStage: number | null;
  responseStage: number | null;
  alwaysMatching: boolean;
  stopsRuleset: boolean;
  terminatesRequest: boolean;
  targetName: string | null;
}

interface RuleSite {
  line: number;
  start: number;
  end: number;
  label: string;
  ruleset: RulesetId;
  requestStage: number | null;
  responseStage: number | null;
}

interface DefaultsSeed {
  stops: Map<RulesetId, RuleSite>;
  terminator: RuleSite | null;
}

interface ArmState extends DefaultsSeed {
  selectedBackend: RuleSite | null;
  lastDefaultBackend: RuleSite | null;
  seen: RuleSite[];
  maxRequestStage: number;
  maxResponseStage: number;
  lastRequestSite: RuleSite | null;
  lastResponseSite: RuleSite | null;
}

export interface RuleFlowDiagnostics {
  unreachable: vscode.Diagnostic[];
  misplaced: vscode.Diagnostic[];
}

const RULE_STARTS = new Set([
  "use_backend",
  "default_backend",
  "redirect",
  "use-server",
  "force-persist",
  "ignore-persist",
  "http-request",
  "http-response",
  "http-after-response",
  "stats",
  "tcp-request",
  "tcp-response",
  "quic-initial",
  "monitor",
  "server",
  "server-template",
]);

// The settings pass reads proxy eligibility, persistence and ACL overrides
// in addition to the directives handled by the rule classifier.
const FLOW_INPUTS = new Set([
  ...RULE_STARTS,
  "acl",
  "option",
  "no",
  "disabled",
  "enabled",
  "be-unpublished",
  "force-be-switch",
]);

export function affectsRuleFlow(line: ParsedLine): boolean {
  const keyword = line.tokens[0]?.text.toLowerCase() ?? "";
  return line.isSectionHeader || keyword.startsWith(".") || FLOW_INPUTS.has(keyword);
}

const schemaKeywordCache = new WeakMap<HaproxySchema, Set<string>>();

function schemaHasKeyword(schema: HaproxySchema, keyword: string): boolean {
  let known = schemaKeywordCache.get(schema);
  if (!known) {
    known = new Set<string>();
    for (const name of Object.keys(schema.keywords)) {
      known.add(name);
      const space = name.indexOf(" ");
      if (space > 0) {
        known.add(name.slice(0, space));
      }
    }
    schemaKeywordCache.set(schema, known);
  }
  return known.has(keyword);
}

function actionName(token: string | undefined): string | null {
  if (!token) {
    return null;
  }
  const lower = token.toLowerCase();
  const paren = lower.indexOf("(");
  return paren >= 0 ? lower.slice(0, paren) : lower;
}

function tokenIs(line: ParsedLine, index: number, value: string): boolean {
  return line.tokens[index]?.text.toLowerCase() === value;
}

function hasIgnoreEmpty(line: ParsedLine, afterDirective: number): boolean {
  const end = conditionalStartIndex(line, afterDirective);
  for (let i = afterDirective + 1; i < end; i += 1) {
    if (line.tokens[i].text.toLowerCase() === "ignore-empty") {
      return true;
    }
  }
  return false;
}

function recordAclOverride(line: ParsedLine, declaredConstants: Set<string>): void {
  const name = unquoteConfigToken(line.tokens[1]?.text ?? "");
  if (name === "TRUE" || name === "FALSE") {
    declaredConstants.add(name);
  }
}

function trivialConditionAlwaysTrue(kind: string, raw: string): boolean {
  const negated = raw.startsWith("!");
  const name = negated ? raw.slice(1) : raw;
  if (kind === "if") {
    return (!negated && name === "TRUE") || (negated && name === "FALSE");
  }
  return (!negated && name === "FALSE") || (negated && name === "TRUE");
}

export function isAlwaysMatching(
  line: ParsedLine,
  afterDirective: number,
  declaredConstants?: ReadonlySet<string>,
  start = conditionalStartIndex(line, afterDirective),
): boolean {
  if (start >= line.tokens.length) {
    return true;
  }
  const kind = line.tokens[start].text.toLowerCase();
  if (start + 2 !== line.tokens.length) {
    return false;
  }
  const raw = unquoteConfigToken(line.tokens[start + 1].text);
  // HAProxy resolves a case-sensitive ACL name before consulting built-ins.
  return !declaredConstants?.has(raw.replace(/^!/, "")) && trivialConditionAlwaysTrue(kind, raw);
}

function httpRequestFinal(action: string | null, line: ParsedLine): boolean {
  if (!action) {
    return false;
  }
  if (action === "redirect") {
    return !hasIgnoreEmpty(line, 1);
  }
  return (
    action === "allow" ||
    action === "deny" ||
    action === "tarpit" ||
    action === "auth" ||
    action === "return" ||
    action === "reject" ||
    action === "silent-drop" ||
    action === "use-service"
  );
}

function httpRequestTerminator(action: string | null, line: ParsedLine): boolean {
  if (!action || action === "allow") {
    return false;
  }
  return httpRequestFinal(action, line);
}

function httpResponseFinal(action: string | null, line: ParsedLine): boolean {
  if (!action) {
    return false;
  }
  if (action === "redirect") {
    return !hasIgnoreEmpty(line, 1);
  }
  return action === "allow" || action === "deny" || action === "return" || action === "silent-drop";
}

function tcpRequestFinal(phase: string, action: string | null): boolean {
  if (!action) {
    return false;
  }
  if (action === "accept" || action === "reject" || action === "silent-drop") {
    return true;
  }
  return phase === "content" && (action === "use-service" || action === "switch-mode");
}

function tcpRequestTerminator(action: string | null): boolean {
  return action === "reject" || action === "silent-drop" || action === "use-service";
}

function tcpResponseFinal(action: string | null): boolean {
  return (
    action === "accept" || action === "reject" || action === "close" || action === "silent-drop"
  );
}

function tcpRequestPhase(
  phase: string | undefined,
): { ruleset: RulesetId; requestStage: number } | null {
  if (phase === "connection") {
    return { ruleset: "tcp-request-connection", requestStage: REQUEST_STAGE.tcpConnection };
  }
  if (phase === "session") {
    return { ruleset: "tcp-request-session", requestStage: REQUEST_STAGE.tcpSession };
  }
  if (phase === "content") {
    return { ruleset: "tcp-request-content", requestStage: REQUEST_STAGE.tcpContent };
  }
  return null;
}

function siteFrom(rule: ClassifiedRule): RuleSite {
  const token = rule.line.tokens[0];
  return {
    line: rule.line.line,
    start: token.start,
    end: token.end,
    label: rule.label,
    ruleset: rule.ruleset,
    requestStage: rule.requestStage,
    responseStage: rule.responseStage,
  };
}

function classifySwitchingRule(
  line: ParsedLine,
  schema: HaproxySchema,
  first: string,
): ClassifiedRule | null {
  if (first === "use_backend" && schemaHasKeyword(schema, "use_backend") && line.tokens[1]) {
    return {
      line,
      keyword: first,
      label: "use_backend",
      ruleset: "use_backend",
      action: null,
      afterDirective: 0,
      requestStage: REQUEST_STAGE.useBackend,
      responseStage: null,
      alwaysMatching: isAlwaysMatching(line, 0),
      stopsRuleset: true,
      terminatesRequest: false,
      targetName: unquoteConfigToken(line.tokens[1].text),
    };
  }

  if (
    first === "default_backend" &&
    schemaHasKeyword(schema, "default_backend") &&
    line.tokens[1]
  ) {
    return {
      line,
      keyword: first,
      label: "default_backend",
      ruleset: "default_backend",
      action: null,
      afterDirective: 0,
      requestStage: REQUEST_STAGE.useBackend,
      responseStage: null,
      alwaysMatching: true,
      stopsRuleset: false,
      terminatesRequest: false,
      targetName: unquoteConfigToken(line.tokens[1].text),
    };
  }

  if (first === "redirect" && schemaHasKeyword(schema, "redirect")) {
    const ignoreEmpty = hasIgnoreEmpty(line, 0);
    return {
      line,
      keyword: first,
      label: "redirect",
      ruleset: "redirect",
      action: "redirect",
      afterDirective: 0,
      requestStage: REQUEST_STAGE.redirect,
      responseStage: null,
      alwaysMatching: isAlwaysMatching(line, 0),
      stopsRuleset: !ignoreEmpty,
      terminatesRequest: !ignoreEmpty,
      targetName: null,
    };
  }

  if (first === "use-server" && schemaHasKeyword(schema, "use-server") && line.tokens[1]) {
    return {
      line,
      keyword: first,
      label: "use-server",
      ruleset: "use-server",
      action: null,
      afterDirective: 0,
      requestStage: REQUEST_STAGE.useServer,
      responseStage: null,
      alwaysMatching: isAlwaysMatching(line, 0),
      // A matching server can be down. Persistence is resolved in the proxy context.
      stopsRuleset: false,
      terminatesRequest: false,
      targetName: line.tokens[1].text,
    };
  }

  if (
    (first === "force-persist" || first === "ignore-persist") &&
    schemaHasKeyword(schema, first)
  ) {
    return {
      line,
      keyword: first,
      label: first,
      ruleset: "persist",
      action: null,
      afterDirective: 0,
      requestStage: REQUEST_STAGE.persist,
      responseStage: null,
      alwaysMatching: isAlwaysMatching(line, 0),
      stopsRuleset: true,
      terminatesRequest: false,
      targetName: null,
    };
  }

  return null;
}

function classifyHttpRule(
  line: ParsedLine,
  schema: HaproxySchema,
  first: string,
): ClassifiedRule | null {
  if (first === "http-request" && schemaHasKeyword(schema, "http-request")) {
    const action = actionName(line.tokens[1]?.text);
    return {
      line,
      keyword: first,
      label: action ? `http-request ${action}` : "http-request",
      ruleset: "http-request",
      action,
      afterDirective: 1,
      requestStage: REQUEST_STAGE.httpRequest,
      responseStage: null,
      alwaysMatching: isAlwaysMatching(line, 1),
      stopsRuleset: httpRequestFinal(action, line),
      terminatesRequest: httpRequestTerminator(action, line),
      targetName: null,
    };
  }

  if (first === "http-response" && schemaHasKeyword(schema, "http-response")) {
    const action = actionName(line.tokens[1]?.text);
    return {
      line,
      keyword: first,
      label: action ? `http-response ${action}` : "http-response",
      ruleset: "http-response",
      action,
      afterDirective: 1,
      requestStage: null,
      responseStage: RESPONSE_STAGE.httpResponse,
      alwaysMatching: isAlwaysMatching(line, 1),
      stopsRuleset: httpResponseFinal(action, line),
      terminatesRequest: false,
      targetName: null,
    };
  }

  if (first === "http-after-response" && schemaHasKeyword(schema, "http-after-response")) {
    const action = actionName(line.tokens[1]?.text);
    return {
      line,
      keyword: first,
      label: action ? `http-after-response ${action}` : "http-after-response",
      ruleset: "http-after-response",
      action,
      afterDirective: 1,
      requestStage: null,
      responseStage: RESPONSE_STAGE.httpAfterResponse,
      alwaysMatching: isAlwaysMatching(line, 1),
      stopsRuleset: action === "allow",
      terminatesRequest: false,
      targetName: null,
    };
  }

  if (first === "stats" && tokenIs(line, 1, "http-request") && schemaHasKeyword(schema, "stats")) {
    const action = actionName(line.tokens[2]?.text);
    return {
      line,
      keyword: "stats http-request",
      label: action ? `stats http-request ${action}` : "stats http-request",
      ruleset: "stats-http-request",
      action,
      afterDirective: 2,
      requestStage: REQUEST_STAGE.httpRequest,
      responseStage: null,
      alwaysMatching: isAlwaysMatching(line, 2),
      stopsRuleset: isAlwaysMatching(line, 2),
      terminatesRequest: false,
      targetName: null,
    };
  }

  return null;
}

function classifyTcpRule(
  line: ParsedLine,
  schema: HaproxySchema,
  first: string,
): ClassifiedRule | null {
  if (first === "tcp-request" && schemaHasKeyword(schema, "tcp-request")) {
    const phase = line.tokens[1]?.text.toLowerCase();
    const phaseInfo = tcpRequestPhase(phase);
    if (!phase || !phaseInfo) {
      return null;
    }
    const action = actionName(line.tokens[2]?.text);
    return {
      line,
      keyword: `tcp-request ${phase}`,
      label: action ? `tcp-request ${phase} ${action}` : `tcp-request ${phase}`,
      ruleset: phaseInfo.ruleset,
      action,
      afterDirective: 2,
      requestStage: phaseInfo.requestStage,
      responseStage: null,
      alwaysMatching: isAlwaysMatching(line, 2),
      stopsRuleset: tcpRequestFinal(phase, action),
      terminatesRequest: tcpRequestTerminator(action),
      targetName: null,
    };
  }

  if (
    first === "tcp-response" &&
    tokenIs(line, 1, "content") &&
    schemaHasKeyword(schema, "tcp-response")
  ) {
    const action = actionName(line.tokens[2]?.text);
    return {
      line,
      keyword: "tcp-response content",
      label: action ? `tcp-response content ${action}` : "tcp-response content",
      ruleset: "tcp-response-content",
      action,
      afterDirective: 2,
      requestStage: null,
      responseStage: RESPONSE_STAGE.tcpResponse,
      alwaysMatching: isAlwaysMatching(line, 2),
      stopsRuleset: tcpResponseFinal(action),
      terminatesRequest: false,
      targetName: null,
    };
  }

  return null;
}

function classifyOtherRule(
  line: ParsedLine,
  schema: HaproxySchema,
  first: string,
): ClassifiedRule | null {
  if (first === "quic-initial" && schemaHasKeyword(schema, "quic-initial")) {
    const action = actionName(line.tokens[1]?.text);
    const allowed = keywordGroupSet(schema, "quic_initial_actions");
    if (action && allowed.size > 0 && !allowed.has(action)) {
      return null;
    }
    return {
      line,
      keyword: first,
      label: action ? `quic-initial ${action}` : "quic-initial",
      ruleset: "quic-initial",
      action,
      afterDirective: 1,
      requestStage: REQUEST_STAGE.quic,
      responseStage: null,
      alwaysMatching: isAlwaysMatching(line, 1),
      stopsRuleset:
        action === "accept" ||
        action === "reject" ||
        action === "dgram-drop" ||
        action === "send-retry",
      terminatesRequest: action === "reject" || action === "dgram-drop",
      targetName: null,
    };
  }

  if (first === "monitor" && tokenIs(line, 1, "fail") && schemaHasKeyword(schema, "monitor fail")) {
    return {
      line,
      keyword: "monitor fail",
      label: "monitor fail",
      ruleset: "monitor-fail",
      action: null,
      afterDirective: 1,
      requestStage: REQUEST_STAGE.monitorFail,
      responseStage: null,
      alwaysMatching: isAlwaysMatching(line, 1),
      stopsRuleset: false,
      terminatesRequest: false,
      targetName: null,
    };
  }

  if (
    (first === "server" || first === "server-template") &&
    schemaHasKeyword(schema, first) &&
    line.tokens[1]
  ) {
    return {
      line,
      keyword: first,
      label: first,
      ruleset: "listen-server",
      action: null,
      afterDirective: 0,
      requestStage: REQUEST_STAGE.useServer,
      responseStage: null,
      alwaysMatching: true,
      stopsRuleset: false,
      terminatesRequest: false,
      targetName: line.tokens[1].text,
    };
  }

  return null;
}

function classifyRule(line: ParsedLine, schema: HaproxySchema): ClassifiedRule | null {
  if (line.tokens.length === 0) {
    return null;
  }
  const raw = line.tokens[0].text;
  const first = raw.toLowerCase();
  if (!RULE_STARTS.has(first)) {
    return null;
  }
  return (
    classifySwitchingRule(line, schema, first) ??
    classifyHttpRule(line, schema, first) ??
    classifyTcpRule(line, schema, first) ??
    classifyOtherRule(line, schema, first)
  );
}

function emptyArm(seed?: DefaultsSeed | null): ArmState {
  return {
    stops: new Map(seed?.stops ?? []),
    terminator: seed?.terminator ?? null,
    selectedBackend: null,
    lastDefaultBackend: null,
    seen: [],
    maxRequestStage: 0,
    maxResponseStage: 0,
    lastRequestSite: null,
    lastResponseSite: null,
  };
}

function persistOption(line: ParsedLine, active: boolean): boolean | undefined {
  if (!active) {
    return undefined;
  }
  if (tokenIs(line, 0, "option") && tokenIs(line, 1, "persist")) {
    return true;
  }
  if (tokenIs(line, 0, "no") && tokenIs(line, 1, "option") && tokenIs(line, 2, "persist")) {
    return false;
  }
  return undefined;
}

interface SectionFlowFlags {
  header: ReturnType<typeof parseSectionHeader>;
  name: string | null;
  type: string;
  disabled: boolean | undefined;
  unpublished: boolean;
  forceSwitch: boolean;
  defaultBackend: RuleSite | null;
}

function sectionFlagsFromHeader(line: ParsedLine, schema: HaproxySchema): SectionFlowFlags {
  const header = parseSectionHeader(line, schema);
  return {
    header,
    name: header?.name ?? line.tokens[1]?.text ?? null,
    type: header?.sectionType ?? line.tokens[0]?.text.toLowerCase() ?? "",
    disabled: undefined,
    unpublished: false,
    forceSwitch: false,
    defaultBackend: null,
  };
}

function applySectionFlowKeyword(
  flags: SectionFlowFlags,
  line: ParsedLine,
  keyword: string | undefined,
  declaredConstants: Set<string>,
): void {
  if (keyword === "disabled") {
    flags.disabled = true;
    return;
  }
  if (keyword === "enabled") {
    flags.disabled = false;
    return;
  }
  if (keyword === "be-unpublished") {
    flags.unpublished = true;
    return;
  }
  if (keyword === "force-be-switch" && isAlwaysMatching(line, 0, declaredConstants)) {
    flags.forceSwitch = true;
    return;
  }
  if (
    keyword === "default_backend" &&
    line.tokens[1] &&
    isAlwaysMatching(line, 0, declaredConstants)
  ) {
    flags.defaultBackend = {
      line: line.line,
      start: line.tokens[0]?.start ?? 0,
      end: line.tokens[0]?.end ?? 0,
      label: "default_backend",
      ruleset: "default_backend",
      requestStage: REQUEST_STAGE.useBackend,
      responseStage: null,
    };
  }
}

function recordInheritedProxyFlags(
  line: ParsedLine,
  flags: SectionFlowFlags,
  inherited: SectionFlowFlags | undefined,
  disabled: Set<string>,
  forceSwitch: Set<number>,
  inheritedDefaultBackend: Map<number, RuleSite>,
): void {
  const isDisabled = flags.disabled ?? inherited?.disabled ?? false;
  if (flags.name && (flags.type === "backend" || flags.type === "listen") && isDisabled) {
    disabled.add(flags.name);
  }
  if (flags.name && flags.unpublished) {
    disabled.add(flags.name);
  }
  if (flags.forceSwitch || inherited?.forceSwitch) {
    forceSwitch.add(line.line);
  }
  if (flags.type === "listen" && inherited?.defaultBackend) {
    inheritedDefaultBackend.set(line.line, inherited.defaultBackend);
  }
}

function inheritSectionFlowFlags(
  parsed: ParsedLine[],
  branches: ReturnType<typeof conditionalBranchInfoForDocument>,
  schema: HaproxySchema,
  sections: Map<number, SectionFlowFlags>,
): {
  disabled: Set<string>;
  forceSwitch: Set<number>;
  inheritedDefaultBackend: Map<number, RuleSite>;
} {
  const disabled = new Set<string>();
  const forceSwitch = new Set<number>();
  const inheritedDefaultBackend = new Map<number, RuleSite>();
  const defaults = new DefaultsInheritance<SectionFlowFlags>(schema);
  for (const line of parsed) {
    const branchState = branches[line.line]?.branchState;
    if (branchState && isInactiveConditionalBranch(branchState)) {
      continue;
    }
    const flags = sections.get(line.line);
    if (!flags?.header) {
      continue;
    }
    if (flags.type === "defaults") {
      defaults.add(flags.header, flags);
      continue;
    }
    recordInheritedProxyFlags(
      line,
      flags,
      defaults.parentFor(flags.header),
      disabled,
      forceSwitch,
      inheritedDefaultBackend,
    );
  }
  return { disabled, forceSwitch, inheritedDefaultBackend };
}

function collectProxySettings(
  parsed: ParsedLine[],
  branches: ReturnType<typeof conditionalBranchInfoForDocument>,
  schema: HaproxySchema,
): {
  disabled: Set<string>;
  persist: Map<number, boolean>;
  forced: Set<number>;
  forceSwitch: Set<number>;
  inheritedDefaultBackend: Map<number, RuleSite>;
} {
  const persist = new Map<number, boolean>();
  const forced = new Set<number>();
  const sections = new Map<number, SectionFlowFlags>();
  let firstPersistenceRule = true;
  let uncertainIgnorePersist = false;
  const declaredConstants = new Set<string>();
  let section = -1;
  let currentFlags: SectionFlowFlags | null = null;
  const collectPersistence = (
    line: ParsedLine,
    keyword: string | undefined,
    active: boolean,
  ): void => {
    // Proxy options apply even when written below the rules they affect.
    const option = persistOption(line, active);
    if (option !== undefined) {
      persist.set(section, option);
    }
    if (keyword === "acl") {
      recordAclOverride(line, declaredConstants);
    }
    // HAProxy evaluates persistence before selecting a server. An earlier
    // conditional ignore-persist may win even if force-persist follows it.
    // An unknown ignore-persist may still win at runtime, but an unknown
    // force-persist must not hide a later definite force-persist.
    if (keyword !== "force-persist" && keyword !== "ignore-persist") {
      return;
    }
    if (!active) {
      if (firstPersistenceRule && keyword === "ignore-persist") {
        uncertainIgnorePersist = true;
      }
      return;
    }
    if (!firstPersistenceRule) {
      return;
    }
    firstPersistenceRule = false;
    if (
      !uncertainIgnorePersist &&
      keyword === "force-persist" &&
      isAlwaysMatching(line, 0, declaredConstants)
    ) {
      forced.add(section);
    }
  };

  for (const line of parsed) {
    const branchState = branches[line.line]?.branchState;
    if (branchState && isInactiveConditionalBranch(branchState)) {
      continue;
    }
    if (line.isSectionHeader) {
      section = line.line;
      firstPersistenceRule = true;
      uncertainIgnorePersist = false;
      declaredConstants.clear();
      currentFlags = sectionFlagsFromHeader(line, schema);
      sections.set(section, currentFlags);
      continue;
    }
    const keyword = line.tokens[0]?.text.toLowerCase();
    const active = branchState === "active";
    collectPersistence(line, keyword, active);
    if (currentFlags && active) {
      applySectionFlowKeyword(currentFlags, line, keyword, declaredConstants);
    }
  }

  return { persist, forced, ...inheritSectionFlowFlags(parsed, branches, schema, sections) };
}

function isDynamicBackendName(target: string | null): boolean {
  return !!target && (target.includes("%") || target.includes("$"));
}

function guaranteedBackend(
  rule: ClassifiedRule,
  disabled: Set<string>,
  forceSwitch: boolean,
): boolean {
  const target = rule.targetName;
  // A runtime name can fail to resolve, or resolve to an ineligible backend.
  return !!target && !isDynamicBackendName(target) && (forceSwitch || !disabled.has(target));
}

function switchStopsRuleset(rule: ClassifiedRule, settings: ProxyFlowSettings): boolean {
  const { disabled, forceSwitch, stopOnIneligibleDynamicBackend } = settings;
  const target = rule.targetName;
  if (!target || forceSwitch || disabled.size === 0) {
    return !!target;
  }
  // An unresolved runtime name falls back to default_backend. A resolved
  // but ineligible backend can allow evaluation of the next use_backend.
  return isDynamicBackendName(target) ? stopOnIneligibleDynamicBackend : !disabled.has(target);
}

function unreachableDiagnostic(
  document: vscode.TextDocument,
  line: ParsedLine,
  message: string,
  related: RuleSite,
  branchKey: string,
): vscode.Diagnostic {
  const textLength = line.textLength ?? document.lineAt(line.line).text.length;
  const diagnostic = makeDiagnostic(
    new vscode.Range(line.line, 0, line.line, textLength),
    message,
    vscode.DiagnosticSeverity.Warning,
    UNREACHABLE_RULE_CODE,
  );
  diagnostic.tags = [vscode.DiagnosticTag.Unnecessary];
  diagnostic.relatedInformation = [
    new vscode.DiagnosticRelatedInformation(
      new vscode.Location(
        document.uri,
        new vscode.Range(related.line, related.start, related.line, related.end),
      ),
      related.label,
    ),
  ];
  return setDiagnosticFacts(diagnostic, {
    kind: "unreachable-rule",
    relatedLine: related.line,
    stage: related.requestStage ?? related.responseStage,
    branchKey,
    reason: message,
  });
}

function misplacedDiagnostic(
  document: vscode.TextDocument,
  rule: ClassifiedRule,
  earlierRunning: RuleSite,
  branchKey: string,
): vscode.Diagnostic {
  const token = rule.line.tokens[0];
  const diagnostic = makeDiagnostic(
    new vscode.Range(rule.line.line, token.start, rule.line.line, token.end),
    `'${rule.keyword}' is placed after '${earlierRunning.label}' at line ${earlierRunning.line + 1} and still runs first.`,
    // HAProxy accepts both orders for a fallback backend or the two HTTP response phases.
    earlierRunning.ruleset === "default_backend" ||
      (rule.ruleset === "http-response" && earlierRunning.ruleset === "http-after-response")
      ? vscode.DiagnosticSeverity.Information
      : vscode.DiagnosticSeverity.Warning,
    MISPLACED_RULE_CODE,
  );
  diagnostic.relatedInformation = [
    new vscode.DiagnosticRelatedInformation(
      new vscode.Location(
        document.uri,
        new vscode.Range(
          earlierRunning.line,
          earlierRunning.start,
          earlierRunning.line,
          earlierRunning.end,
        ),
      ),
      earlierRunning.label,
    ),
  ];
  return setDiagnosticFacts(diagnostic, {
    kind: "misplaced-rule",
    relatedLine: earlierRunning.line,
    stage: rule.requestStage ?? rule.responseStage,
    branchKey,
    reason: "misplaced",
  });
}

function rememberStop(arm: DefaultsSeed, rule: ClassifiedRule, site: RuleSite): void {
  if (!rule.alwaysMatching || !rule.stopsRuleset) {
    return;
  }
  arm.stops.set(rule.ruleset, site);
  if (
    rule.terminatesRequest &&
    rule.requestStage !== null &&
    rule.requestStage < (arm.terminator?.requestStage ?? Infinity)
  ) {
    arm.terminator = site;
  }
}

function finalRuleset(ruleset: RulesetId): boolean {
  return (
    ruleset.startsWith("http") ||
    ruleset.startsWith("tcp") ||
    ruleset.startsWith("quic") ||
    ruleset.startsWith("stats")
  );
}

interface InspectContext {
  document: vscode.TextDocument;
  line: ParsedLine;
  rule: ClassifiedRule;
  arm: ArmState;
  sectionType: string | null;
  disabled: Set<string>;
  forceSwitch: boolean;
  listenShadow: RuleSite | null;
  collectingDefaults: DefaultsSeed | null;
  parsed: ParsedLine[];
  unreachable: vscode.Diagnostic[];
  misplaced: vscode.Diagnostic[];
  branchKey: string;
}

function reportMisplaced(ctx: InspectContext): void {
  const { rule, arm, document, misplaced } = ctx;
  if (
    rule.requestStage !== null &&
    arm.maxRequestStage > rule.requestStage &&
    arm.lastRequestSite
  ) {
    misplaced.push(misplacedDiagnostic(document, rule, arm.lastRequestSite, ctx.branchKey));
  } else if (
    rule.requestStage !== null &&
    rule.requestStage < REQUEST_STAGE.useBackend &&
    arm.lastDefaultBackend
  ) {
    // A fallback is only an ordering tip. Never let it mask a real ordering warning.
    misplaced.push(misplacedDiagnostic(document, rule, arm.lastDefaultBackend, ctx.branchKey));
  }
  if (
    rule.responseStage !== null &&
    arm.maxResponseStage > rule.responseStage &&
    arm.lastResponseSite
  ) {
    misplaced.push(misplacedDiagnostic(document, rule, arm.lastResponseSite, ctx.branchKey));
  }
}

function reportCrossStage(ctx: InspectContext): boolean {
  const { arm, rule, document, line, unreachable } = ctx;
  if (
    !arm.terminator ||
    rule.requestStage === null ||
    arm.terminator.requestStage === null ||
    rule.requestStage <= arm.terminator.requestStage
  ) {
    return false;
  }
  unreachable.push(
    unreachableDiagnostic(
      document,
      line,
      `'${rule.keyword}' is unreachable because an earlier '${arm.terminator.label}' at line ${arm.terminator.line + 1} always ends the request.`,
      arm.terminator,
      ctx.branchKey,
    ),
  );
  return true;
}

function reportShadowedDefault(
  ctx: InspectContext,
  fallback: ParsedLine,
  switchSite: RuleSite,
): void {
  const order = switchSite.line < fallback.line ? "an earlier" : "a later";
  ctx.unreachable.push(
    unreachableDiagnostic(
      ctx.document,
      fallback,
      `'default_backend' is unreachable because ${order} 'use_backend' at line ${switchSite.line + 1} always matches.`,
      switchSite,
      ctx.branchKey,
    ),
  );
}

function reportDefaultBackend(ctx: InspectContext): {
  flagged: boolean;
  listenShadow: RuleSite | null;
} {
  const { arm, rule, document, line, unreachable, sectionType, disabled, forceSwitch } = ctx;
  const currentSite = siteFrom(rule);
  let flagged = false;
  const switchStop = arm.selectedBackend;
  if (switchStop) {
    reportShadowedDefault(ctx, line, switchStop);
    flagged = true;
  } else if (arm.lastDefaultBackend) {
    const previous = ctx.parsed[arm.lastDefaultBackend.line];
    if (previous) {
      unreachable.push(
        unreachableDiagnostic(
          document,
          previous,
          `'default_backend' is unreachable because a later 'default_backend' at line ${line.line + 1} replaces it.`,
          currentSite,
          ctx.branchKey,
        ),
      );
    }
  }
  arm.lastDefaultBackend = currentSite;
  let listenShadow = ctx.listenShadow;
  if (sectionType === "listen" && guaranteedBackend(rule, disabled, forceSwitch) && !listenShadow) {
    listenShadow = currentSite;
  }
  return { flagged, listenShadow };
}

function reportSameRuleset(ctx: InspectContext): boolean {
  const stop = ctx.arm.stops.get(ctx.rule.ruleset);
  if (!stop) {
    return false;
  }
  const message = finalRuleset(ctx.rule.ruleset)
    ? `'${ctx.rule.keyword}' is unreachable because an earlier '${stop.label}' at line ${stop.line + 1} is final and always matches.`
    : `'${ctx.rule.keyword}' is unreachable because an earlier '${stop.label}' at line ${stop.line + 1} always matches.`;
  ctx.unreachable.push(unreachableDiagnostic(ctx.document, ctx.line, message, stop, ctx.branchKey));
  return true;
}

function flagEarlierLaterStageRules(ctx: InspectContext, terminator: RuleSite): void {
  for (const seen of ctx.arm.seen) {
    if (
      seen.requestStage !== null &&
      terminator.requestStage !== null &&
      seen.requestStage > terminator.requestStage
    ) {
      const seenLine = ctx.parsed[seen.line];
      if (seenLine) {
        ctx.unreachable.push(
          unreachableDiagnostic(
            ctx.document,
            seenLine,
            `'${seen.ruleset}' is unreachable because a later '${terminator.label}' at line ${terminator.line + 1} always ends the request.`,
            terminator,
            ctx.branchKey,
          ),
        );
      }
    }
  }
}

function rememberSeen(arm: ArmState, rule: ClassifiedRule, currentSite: RuleSite): void {
  if (
    rule.ruleset !== "default_backend" &&
    rule.requestStage !== null &&
    rule.requestStage >= arm.maxRequestStage
  ) {
    arm.maxRequestStage = rule.requestStage;
    arm.lastRequestSite = currentSite;
  }
  if (rule.responseStage !== null && rule.responseStage >= arm.maxResponseStage) {
    arm.maxResponseStage = rule.responseStage;
    arm.lastResponseSite = currentSite;
  }
}

function inspectRule(ctx: InspectContext): RuleSite | null {
  const currentSite = siteFrom(ctx.rule);
  let flagged = reportCrossStage(ctx);
  let listenShadow = ctx.listenShadow;
  if (!flagged && ctx.rule.ruleset === "default_backend") {
    ctx.listenShadow = listenShadow;
    const reported = reportDefaultBackend(ctx);
    flagged = reported.flagged;
    listenShadow = reported.listenShadow;
  } else if (!flagged) {
    flagged = reportSameRuleset(ctx);
  }

  if (
    !flagged &&
    ctx.sectionType === "listen" &&
    ctx.rule.ruleset === "use-server" &&
    listenShadow
  ) {
    ctx.unreachable.push(
      unreachableDiagnostic(
        ctx.document,
        ctx.line,
        `'use-server' is unused because '${listenShadow.label}' at line ${listenShadow.line + 1} always takes precedence.`,
        listenShadow,
        ctx.branchKey,
      ),
    );
    flagged = true;
  }

  if (!flagged) {
    // Keep only live candidates for a subsequently declared earlier-stage stop.
    ctx.arm.seen.push(currentSite);
    const previousTerminator = ctx.arm.terminator;
    rememberStop(ctx.arm, ctx.rule, currentSite);
    if (ctx.collectingDefaults) {
      rememberStop(ctx.collectingDefaults, ctx.rule, currentSite);
    }
    if (
      ctx.rule.ruleset === "use_backend" &&
      ctx.rule.alwaysMatching &&
      guaranteedBackend(ctx.rule, ctx.disabled, ctx.forceSwitch)
    ) {
      ctx.arm.selectedBackend = currentSite;
      // The default runs after all switches, regardless of declaration order.
      if (ctx.arm.lastDefaultBackend) {
        const fallback = ctx.parsed[ctx.arm.lastDefaultBackend.line];
        if (fallback) {
          reportShadowedDefault(ctx, fallback, currentSite);
        }
      }
      if (ctx.sectionType === "listen") {
        listenShadow = currentSite;
      }
    }
    if (ctx.arm.terminator && ctx.arm.terminator !== previousTerminator) {
      flagEarlierLaterStageRules(ctx, ctx.arm.terminator);
    }
  }

  if (!flagged) {
    reportMisplaced(ctx);
    rememberSeen(ctx.arm, ctx.rule, currentSite);
  }
  return listenShadow;
}

interface ProxyFlowSettings {
  schema: HaproxySchema;
  declaredConstants: Set<string>;
  disabled: Set<string>;
  forceSwitch: boolean;
  persistent: boolean;
  stopOnIneligibleDynamicBackend: boolean;
}

function classifyProxyRule(line: ParsedLine, settings: ProxyFlowSettings): ClassifiedRule | null {
  const { declaredConstants, schema, persistent } = settings;
  if (tokenIs(line, 0, "acl")) {
    recordAclOverride(line, declaredConstants);
    return null;
  }
  const rule = classifyRule(line, schema);
  if (!rule) {
    return null;
  }
  const parsed = actionGrammar(line, schema);
  if (parsed) {
    rule.alwaysMatching = isAlwaysMatching(
      line,
      rule.afterDirective,
      declaredConstants,
      parsed.conditionStart ?? line.tokens.length,
    );
    if (rule.action === "redirect") {
      rule.stopsRuleset = !parsed.groups?.some((group) => group.literal === "ignore-empty");
      if (rule.keyword === "http-request") rule.terminatesRequest = rule.stopsRuleset;
    }
  } else if (rule.alwaysMatching && declaredConstants.size) {
    rule.alwaysMatching = isAlwaysMatching(line, rule.afterDirective, declaredConstants);
  }
  if (rule.ruleset === "use_backend") {
    rule.stopsRuleset = switchStopsRuleset(rule, settings);
  } else if (rule.ruleset === "use-server") {
    rule.stopsRuleset = persistent;
  }
  return rule;
}

export function ruleFlowDiagnostics(
  document: vscode.TextDocument,
  parsed: ParsedLine[],
  schema: HaproxySchema,
): RuleFlowDiagnostics {
  const unreachable: vscode.Diagnostic[] = [];
  const misplaced: vscode.Diagnostic[] = [];
  const branches = conditionalBranchInfoForDocument(parsed);
  const { disabled, persist, forced, forceSwitch, inheritedDefaultBackend } = collectProxySettings(
    parsed,
    branches,
    schema,
  );
  const persistenceDefaults = new DefaultsInheritance<boolean>(schema);
  const settings: ProxyFlowSettings = {
    schema,
    disabled,
    forceSwitch: false,
    declaredConstants: new Set(),
    persistent: false,
    stopOnIneligibleDynamicBackend: legacyApplies(
      schema.version,
      "dynamic-use-backend-stops-switching",
    ),
  };
  const defaults = new DefaultsInheritance<DefaultsSeed | null>(schema);

  let sectionType: string | null = null;
  let collectingDefaults: DefaultsSeed | null = null;
  let armBranch = "";
  let arm = emptyArm();
  const outerArms: { key: string; arm: ArmState; shadow: RuleSite | null }[] = [];
  let listenShadow: RuleSite | null = null;
  const pendingListenServers: ClassifiedRule[] = [];
  let inspectCtx: InspectContext | null = null;

  const flushListenServers = (): void => {
    if (!listenShadow) {
      pendingListenServers.length = 0;
      return;
    }
    for (const rule of pendingListenServers) {
      unreachable.push(
        unreachableDiagnostic(
          document,
          rule.line,
          `'${rule.keyword}' is unused because '${listenShadow.label}' at line ${listenShadow.line + 1} always takes precedence.`,
          listenShadow,
          armBranch,
        ),
      );
    }
    pendingListenServers.length = 0;
  };

  const startSection = (line: ParsedLine): void => {
    flushListenServers();
    outerArms.length = 0;
    collectingDefaults = null;
    const header = parseSectionHeader(line, schema);
    sectionType = header?.sectionType ?? line.tokens[0]?.text.toLowerCase() ?? null;
    listenShadow = inheritedDefaultBackend.get(line.line) ?? null;
    armBranch = "";
    settings.declaredConstants.clear();
    settings.forceSwitch = forceSwitch.has(line.line);
    const inherited = header && persistenceDefaults.parentFor(header);
    settings.persistent = forced.has(line.line) || (persist.get(line.line) ?? inherited ?? false);
    if (sectionType === "defaults" && header) {
      persistenceDefaults.add(header, persist.get(line.line) ?? false);
    }
    if (sectionType === "defaults" && header?.name && !line.anonymousDefaults) {
      collectingDefaults = { stops: new Map(), terminator: null };
      defaults.add(header, collectingDefaults);
      arm = emptyArm();
      return;
    }
    arm = emptyArm(header ? defaults.parentFor(header) : null);
    if (header) {
      defaults.add(header, null);
    }
  };

  const ensureArm = (branchKey: string, uncertain: boolean): void => {
    // Resolved blocks are transparent. Unknown alternatives may inherit a stop
    // but must never contribute one to a sibling, the outer scope or defaults.
    if (branchKey === armBranch) {
      return;
    }
    while (outerArms.length && branchKey !== armBranch && !branchKey.startsWith(armBranch + "/")) {
      flushListenServers();
      const parent = outerArms[outerArms.length - 1];
      outerArms.pop();
      arm = parent.arm;
      armBranch = parent.key;
      listenShadow = parent.shadow;
    }
    if (uncertain && branchKey !== armBranch) {
      flushListenServers();
      outerArms.push({ key: armBranch, arm, shadow: listenShadow });
      arm = { ...emptyArm(arm), selectedBackend: arm.selectedBackend };
    }
    armBranch = branchKey;
  };

  for (const line of parsed) {
    const { branchState, branchKey } = branches[line.line];
    if (isInactiveConditionalBranch(branchState)) {
      continue;
    }
    if (line.isSectionHeader) {
      startSection(line);
      continue;
    }
    if (!sectionType) {
      continue;
    }
    const uncertain = branchState === "unknown";
    ensureArm(branchKey, uncertain);
    const rule = classifyProxyRule(line, settings);
    if (!rule) {
      continue;
    }
    if (rule.ruleset === "listen-server") {
      if (sectionType === "listen") {
        pendingListenServers.push(rule);
      }
      continue;
    }

    if (!inspectCtx) {
      inspectCtx = {
        document,
        line,
        rule,
        arm,
        sectionType,
        disabled,
        forceSwitch: settings.forceSwitch,
        listenShadow,
        collectingDefaults: uncertain ? null : collectingDefaults,
        parsed,
        unreachable,
        misplaced,
        branchKey: armBranch,
      };
    } else {
      inspectCtx.line = line;
      inspectCtx.rule = rule;
      inspectCtx.arm = arm;
      inspectCtx.sectionType = sectionType;
      inspectCtx.forceSwitch = settings.forceSwitch;
      inspectCtx.listenShadow = listenShadow;
      inspectCtx.collectingDefaults = uncertain ? null : collectingDefaults;
      inspectCtx.branchKey = armBranch;
    }
    listenShadow = inspectRule(inspectCtx);
  }

  flushListenServers();
  return { unreachable, misplaced };
}

export interface RuleFlowClassification {
  keyword: string;
  label: string;
  requestStage: number | null;
  responseStage: number | null;
}

export function classifyRuleForFlow(
  line: ParsedLine,
  schema: HaproxySchema,
): RuleFlowClassification | null {
  const rule = classifyRule(line, schema);
  if (!rule) {
    return null;
  }
  return {
    keyword: rule.keyword,
    label: rule.label,
    requestStage: rule.requestStage,
    responseStage: rule.responseStage,
  };
}

export function relatedRuleLine(diagnostic: vscode.Diagnostic): number | null {
  if (diagnostic.source && diagnostic.source !== DIAG_SOURCE) {
    return null;
  }
  const facts = diagnosticFacts(diagnostic);
  if (facts?.kind === "unreachable-rule" || facts?.kind === "misplaced-rule") {
    return facts.relatedLine;
  }
  const related = diagnostic.relatedInformation?.[0];
  return related ? related.location.range.start.line : null;
}
