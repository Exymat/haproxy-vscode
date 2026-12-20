/** Shared types for HAProxy quick-fix rules. */

import * as vscode from "vscode";

import { HaproxyVersionRange } from "../haproxyVersion";
import { HaproxyLanguageData } from "../../language/languageData";
import { HaproxySchema } from "../../schema/types";

export interface CodeActionProvideContext {
  document: vscode.TextDocument;
  context: vscode.CodeActionContext;
  schema?: HaproxySchema;
  languageData?: HaproxyLanguageData;
  maxSymbolLines: number;
}

export interface CodeActionRule {
  id: string;
  codes: readonly string[] | "*";
  appliesTo: HaproxyVersionRange;
  needsSchema: boolean;
  provide: (ctx: CodeActionProvideContext) => vscode.CodeAction[];
}
