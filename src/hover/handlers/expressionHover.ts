/** Provides hover docs for sample fetches, converters, and ACL criteria in expressions. */
import { lifecycleExtras } from "../lifecycle";
import * as vscode from "vscode";

import { LanguageGroupItem } from "../../language/languageData";
import { languageDataIndexFns } from "../../language/languageDataIndexes";
import {
  actionGroupForCompletionKind,
  actionGroupNames,
  actionCompletionKindSet,
  sampleExpressionGroupForKind,
} from "../../schema/semantic";
import { normalizeActionName } from "../../parser/tokenUtils";
import {
  aclRefGroupApplies as aclRefGroupAppliesImpl,
  findGroupItem,
  sampleTokenCandidates,
} from "../helpers";
import { hoverMarkdown } from "../markdown";
import { HoverContext } from "../types";

const aclRefGroupApplies = aclRefGroupAppliesImpl;
const indexFns = languageDataIndexFns;

function findIndexedGroupItem(
  data: HoverContext["data"],
  groupName: string,
  name: string,
): LanguageGroupItem | undefined {
  return indexFns.findIndexedGroupItem(data, groupName, name);
}

function isInExpressionGroups(data: HoverContext["data"], candidate: string): boolean {
  for (const groupName of ["sample_fetches", "sample_converters", "acl_criteria"]) {
    if (findIndexedGroupItem(data, groupName, candidate)) {
      return true;
    }
  }
  return false;
}

function isActionToken(hc: HoverContext, candidate: string, kind: string): boolean {
  const actionName = normalizeActionName(candidate);
  const actionGroups = actionGroupNames(hc.schema);
  const preferred = actionGroupForCompletionKind(hc.schema, kind);
  const groups = preferred
    ? [preferred, ...actionGroups.filter((group) => group !== preferred)]
    : actionGroups;
  for (const group of groups) {
    if (findIndexedGroupItem(hc.data, group, actionName)) {
      return true;
    }
  }
  return false;
}

function resolvesAsSampleFetch(hc: HoverContext): boolean {
  const { ctx, data, cursorOffset } = hc;
  if (!ctx.token || ctx.token.text.startsWith("-")) {
    return false;
  }

  for (const candidate of sampleTokenCandidates(ctx.token.text, cursorOffset)) {
    if (isInExpressionGroups(data, candidate) && !isActionToken(hc, candidate, ctx.kind)) {
      return true;
    }
  }
  return false;
}

function isSampleLikeArgument(hc: HoverContext): boolean {
  const tokenText = hc.ctx.token?.text ?? "";
  return tokenText.includes(".") || tokenText.includes("(");
}

function sampleGroupHover(
  hc: HoverContext,
  groups: Array<"sample_fetches" | "sample_converters" | "acl_criteria">,
): vscode.Hover | null {
  const { ctx, data, range, cursorOffset } = hc;
  if (!ctx.token || ctx.token.text.startsWith("-")) {
    return null;
  }

  for (const candidate of sampleTokenCandidates(ctx.token.text, cursorOffset)) {
    let group: LanguageGroupItem | undefined;
    let extras: string[] = [];
    for (const groupName of groups) {
      group = findIndexedGroupItem(data, groupName, candidate);
      if (group) {
        extras = lifecycleExtras(hc, groupName, candidate);
        break;
      }
    }
    if (!group && groups.length > 1) {
      group = findGroupItem(data, candidate, (groupName) => aclRefGroupApplies(hc, groupName));
    }
    if (group) {
      return new vscode.Hover(
        hoverMarkdown(
          group.name,
          group.signature,
          group.description,
          extras,
          group.docsUrl,
          group.examples,
        ),
        range,
      );
    }
  }

  return null;
}

export function tryExpressionHover(hc: HoverContext): vscode.Hover | null {
  const { ctx } = hc;

  if (ctx.kind === "acl-criterion" && ctx.tokenIndex >= 2) {
    return sampleGroupHover(hc, ["sample_fetches", "acl_criteria"]);
  }

  if (sampleExpressionGroupForKind(hc.schema, ctx.kind) === "sample_fetches") {
    return sampleGroupHover(hc, ["sample_fetches"]);
  }

  if (sampleExpressionGroupForKind(hc.schema, ctx.kind) === "sample_converters") {
    return sampleGroupHover(hc, ["sample_converters"]);
  }

  const isSampleFetchArgument = resolvesAsSampleFetch(hc);
  if (actionCompletionKindSet(hc.schema).has(ctx.kind)) {
    const minIndex = isSampleFetchArgument ? 1 : 2;
    if (ctx.tokenIndex >= minIndex) {
      return sampleGroupHover(hc, ["sample_fetches", "sample_converters", "acl_criteria"]);
    }
  }

  if (isSampleFetchArgument && ctx.tokenIndex > 0 && isSampleLikeArgument(hc)) {
    return sampleGroupHover(hc, ["sample_fetches", "sample_converters", "acl_criteria"]);
  }

  return null;
}
