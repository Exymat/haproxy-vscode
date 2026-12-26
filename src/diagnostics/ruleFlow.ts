/** Classifies HAProxy rules and reports unreachable or misplaced lines. */

import * as vscode from "vscode";

import { diagnosticFacts, setDiagnosticFacts } from "./diagnosticFacts";
import { DIAG_SOURCE, makeDiagnostic } from "./diagnosticUtils";
import { conditionalStartIndex } from "../language/directiveUtils";
import { parseSectionHeader } from "../language/sectionUtils";
import { ParsedLine } from "../parser";
import {
  conditionalBranchInfoForDocument,
  isInactiveConditionalBranch,
} from "../parser/conditionalDirectives";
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

interface ArmState {
  stops: Map<RulesetId, RuleSite>;
  terminator: RuleSite | null;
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

function trivialConditionAlwaysTrue(kind: string, raw: string): boolean {
  const negated = raw.startsWith("!");
  const name = (negated ? raw.slice(1) : raw).toUpperCase();
  if (kind === "if") {
    return (!negated && name === "TRUE") || (negated && name === "FALSE");
  }
  return (!negated && name === "FALSE") || (negated && name === "TRUE");
}

export function isAlwaysMatching(line: ParsedLine, afterDirective: number): boolean {
  const start = conditionalStartIndex(line, afterDirective);
  if (start >= line.tokens.length) {
    return true;
  }
  const kind = line.tokens[start].text.toLowerCase();
  if (start + 2 !== line.tokens.length) {
    return false;
  }
  return trivialConditionAlwaysTrue(kind, line.tokens[start + 1].text);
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
      targetName: line.tokens[1].text,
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
      targetName: line.tokens[1].text,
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
      stopsRuleset: true,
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
  const first = raw === raw.toLowerCase() ? raw : raw.toLowerCase();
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
    lastDefaultBackend: null,
    seen: [],
    maxRequestStage: 0,
    maxResponseStage: 0,
    lastRequestSite: null,
    lastResponseSite: null,
  };
}

function collectDisabledProxies(
  parsed: ParsedLine[],
  branches: ReturnType<typeof conditionalBranchInfoForDocument>,
): Set<string> {
  const disabled = new Set<string>();
  let currentName: string | null = null;
  for (const line of parsed) {
    const branchState = branches[line.line]?.branchState;
    if (branchState && isInactiveConditionalBranch(branchState)) {
      continue;
    }
    if (line.isSectionHeader) {
      const raw = line.tokens[0]?.text ?? "";
      const type = raw === raw.toLowerCase() ? raw : raw.toLowerCase();
      currentName =
        type === "backend" || type === "listen" || type === "frontend"
          ? (line.tokens[1]?.text ?? null)
          : null;
      continue;
    }
    const keyword = line.tokens[0]?.text;
    if (currentName && (keyword === "disabled" || keyword?.toLowerCase() === "disabled")) {
      disabled.add(currentName);
    }
  }
  return disabled;
}

function useBackendEligible(rule: ClassifiedRule, disabled: Set<string>): boolean {
  const target = rule.targetName;
  if (!target || target.includes("%") || target.includes("$")) {
    return true;
  }
  return !disabled.has(target);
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
    vscode.DiagnosticSeverity.Warning,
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

function rememberStop(arm: ArmState, rule: ClassifiedRule, disabled: Set<string>): void {
  if (!rule.alwaysMatching || !rule.stopsRuleset) {
    return;
  }
  if (rule.ruleset === "use_backend" && !useBackendEligible(rule, disabled)) {
    return;
  }
  if (!arm.stops.has(rule.ruleset)) {
    arm.stops.set(rule.ruleset, siteFrom(rule));
  }
  if (rule.terminatesRequest && rule.requestStage !== null) {
    if (!arm.terminator || (arm.terminator.requestStage ?? 99) > rule.requestStage) {
      arm.terminator = siteFrom(rule);
    }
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
  listenShadow: RuleSite | null;
  collectingDefaults: DefaultsSeed | null;
  lineByNumber: Map<number, ParsedLine>;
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

function reportDefaultBackend(ctx: InspectContext): {
  flagged: boolean;
  listenShadow: RuleSite | null;
} {
  const { arm, rule, document, line, unreachable, sectionType, disabled } = ctx;
  const currentSite = siteFrom(rule);
  let flagged = false;
  const switchStop = arm.stops.get("use_backend");
  if (switchStop) {
    unreachable.push(
      unreachableDiagnostic(
        document,
        line,
        `'default_backend' is unreachable because an earlier 'use_backend' at line ${switchStop.line + 1} always matches.`,
        switchStop,
        ctx.branchKey,
      ),
    );
    flagged = true;
  } else if (arm.lastDefaultBackend) {
    const previous = ctx.lineByNumber.get(arm.lastDefaultBackend.line);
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
  if (
    sectionType === "listen" &&
    rule.targetName &&
    !disabled.has(rule.targetName) &&
    !listenShadow
  ) {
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
      const seenLine = ctx.lineByNumber.get(seen.line);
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

function recordDefaultsStop(ctx: InspectContext, currentSite: RuleSite): void {
  const defaultsSeed = ctx.collectingDefaults;
  const { rule, disabled } = ctx;
  if (!defaultsSeed || !rule.alwaysMatching || !rule.stopsRuleset) {
    return;
  }
  if (rule.ruleset === "use_backend" && !useBackendEligible(rule, disabled)) {
    return;
  }
  if (!defaultsSeed.stops.has(rule.ruleset)) {
    defaultsSeed.stops.set(rule.ruleset, currentSite);
  }
  if (
    rule.terminatesRequest &&
    rule.requestStage !== null &&
    (!defaultsSeed.terminator || (defaultsSeed.terminator.requestStage ?? 99) > rule.requestStage)
  ) {
    defaultsSeed.terminator = currentSite;
  }
}

function rememberSeen(arm: ArmState, rule: ClassifiedRule, currentSite: RuleSite): void {
  arm.seen.push(currentSite);
  if (rule.requestStage !== null && rule.requestStage >= arm.maxRequestStage) {
    arm.maxRequestStage = rule.requestStage;
    arm.lastRequestSite = currentSite;
  }
  if (rule.responseStage !== null && rule.responseStage >= arm.maxResponseStage) {
    arm.maxResponseStage = rule.responseStage;
    arm.lastResponseSite = currentSite;
  }
}

function inspectRule(ctx: InspectContext): RuleSite | null {
  reportMisplaced(ctx);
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
    const previousTerminator = ctx.arm.terminator;
    rememberStop(ctx.arm, ctx.rule, ctx.disabled);
    if (
      ctx.sectionType === "listen" &&
      ctx.rule.ruleset === "use_backend" &&
      ctx.rule.alwaysMatching &&
      useBackendEligible(ctx.rule, ctx.disabled) &&
      !listenShadow
    ) {
      listenShadow = currentSite;
    }
    if (ctx.arm.terminator && ctx.arm.terminator !== previousTerminator) {
      flagEarlierLaterStageRules(ctx, ctx.arm.terminator);
    }
  }

  recordDefaultsStop(ctx, currentSite);
  rememberSeen(ctx.arm, ctx.rule, currentSite);
  return listenShadow;
}

function seedFromDefaults(state: DefaultsSeed | undefined): DefaultsSeed | null {
  if (!state) {
    return null;
  }
  return {
    stops: new Map(state.stops),
    terminator: state.terminator,
  };
}

export function ruleFlowDiagnostics(
  document: vscode.TextDocument,
  parsed: ParsedLine[],
  schema: HaproxySchema,
): RuleFlowDiagnostics {
  const unreachable: vscode.Diagnostic[] = [];
  const misplaced: vscode.Diagnostic[] = [];
  const branches = conditionalBranchInfoForDocument(parsed);
  const disabled = collectDisabledProxies(parsed, branches);
  const defaults = new DefaultsInheritance<DefaultsSeed | null>(schema);
  const lineByNumber = new Map<number, ParsedLine>();
  for (const line of parsed) {
    lineByNumber.set(line.line, line);
  }

  let sectionType: string | null = null;
  let anonymousDefaults = false;
  let currentDefaultsSeed: DefaultsSeed | null = null;
  let collectingDefaults: DefaultsSeed | null = null;
  let armBranch = "";
  let arm = emptyArm();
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

  const finishDefaults = (): void => {
    collectingDefaults = null;
  };

  const startSection = (line: ParsedLine): void => {
    flushListenServers();
    finishDefaults();
    const header = parseSectionHeader(line, schema);
    sectionType = header?.sectionType ?? line.tokens[0]?.text.toLowerCase() ?? null;
    anonymousDefaults = line.anonymousDefaults;
    listenShadow = null;
    currentDefaultsSeed = null;
    armBranch = branches[line.line].branchKey;
    if (sectionType === "defaults" && header?.name && !anonymousDefaults) {
      collectingDefaults = { stops: new Map(), terminator: null };
      defaults.add(header, collectingDefaults);
      arm = emptyArm();
      return;
    }
    if (
      header &&
      (sectionType === "frontend" || sectionType === "backend" || sectionType === "listen")
    ) {
      const parent = defaults.parentFor(header);
      currentDefaultsSeed = seedFromDefaults(parent ?? undefined);
      if (header.name) {
        defaults.add(header, null);
      }
    } else if (header) {
      defaults.add(header, null);
    }
    arm = emptyArm(currentDefaultsSeed);
  };

  const ensureArm = (line: ParsedLine): void => {
    const nextBranch = branches[line.line].branchKey;
    if (nextBranch !== armBranch) {
      flushListenServers();
      listenShadow = null;
      armBranch = nextBranch;
      arm = emptyArm(currentDefaultsSeed);
    }
  };

  for (const line of parsed) {
    const branchState = branches[line.line]?.branchState;
    if (branchState && isInactiveConditionalBranch(branchState)) {
      continue;
    }
    if (line.isSectionHeader) {
      startSection(line);
      continue;
    }
    if (!sectionType) {
      continue;
    }
    ensureArm(line);

    const rule = classifyRule(line, schema);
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
        listenShadow,
        collectingDefaults,
        lineByNumber,
        unreachable,
        misplaced,
        branchKey: armBranch,
      };
    } else {
      inspectCtx.line = line;
      inspectCtx.rule = rule;
      inspectCtx.arm = arm;
      inspectCtx.sectionType = sectionType;
      inspectCtx.listenShadow = listenShadow;
      inspectCtx.collectingDefaults = collectingDefaults;
      inspectCtx.branchKey = armBranch;
    }
    listenShadow = inspectRule(inspectCtx);
  }

  flushListenServers();
  finishDefaults();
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
