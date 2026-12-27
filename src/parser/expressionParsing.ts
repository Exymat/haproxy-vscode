/** Parses HAProxy sample-fetch and converter expressions and validates their arguments. */
import {
  INTEGER_ARG,
  MSK4_ARG,
  MSK6_ARG,
  SampleDiagCode,
  SampleDiagnostic,
  sampleIssue,
} from "./expressionTypes";
import { SampleFunction } from "../schema/types";

const ID_RE = /[a-zA-Z0-9_.-]/;

export function isIdChar(ch: string): boolean {
  return ch.length === 1 && ID_RE.test(ch);
}

export function skipSpace(text: string, pos: number): number {
  while (pos < text.length && /\s/.test(text[pos])) {
    pos++;
  }
  return pos;
}

export function readIdentifier(text: string, pos: number): { name: string; end: number } {
  pos = skipSpace(text, pos);
  let end = pos;
  while (end < text.length && isIdChar(text[end])) {
    end++;
  }
  return { name: text.slice(pos, end), end };
}

export interface ParsedArgList {
  args: { text: string; start: number; end: number }[];
  end: number;
  hadParens: boolean;
  error?: SampleDiagnostic;
}

const ARG_ESCAPE_MAP: Record<string, string> = {
  r: "\r",
  n: "\n",
  t: "\t",
  "\\": "\\",
  " ": " ",
  '"': '"',
  "'": "'",
};

function decodeArgEscape(next: string): string | undefined {
  return ARG_ESCAPE_MAP[next];
}

function isArgListTerminator(ch: string, squote: boolean, dquote: boolean): boolean {
  return !squote && !dquote && (ch === "," || ch === ")");
}

export function parseOneArg(
  text: string,
  pos: number,
): { arg: string; start: number; end: number } | { error: SampleDiagnostic } {
  const start = pos;
  let squote = false;
  let dquote = false;
  let out = "";
  while (pos < text.length) {
    const ch = text[pos];
    if (ch === '"' && !squote) {
      dquote = !dquote;
      pos++;
      continue;
    }
    if (ch === "'" && !dquote) {
      squote = !squote;
      pos++;
      continue;
    }
    if (ch === "\\" && !squote && pos + 1 < text.length) {
      const decoded = decodeArgEscape(text[pos + 1]);
      if (decoded !== undefined) {
        out += decoded;
        pos += 2;
        continue;
      }
      out += ch;
      pos++;
      continue;
    }
    if (isArgListTerminator(ch, squote, dquote)) {
      break;
    }
    out += ch;
    pos++;
  }
  if (squote || dquote) {
    return {
      error: sampleIssue(start, pos, "unclosed quote in argument", "sample-syntax"),
    };
  }
  return { arg: out, start, end: pos };
}

function validateArgValue(
  argType: string,
  text: string,
  start: number,
  end: number,
  position: number,
  code: SampleDiagCode = "sample-fetch-args",
): SampleDiagnostic | undefined {
  const norm = argType.toLowerCase();
  if (!text.trim()) {
    return sampleIssue(
      start,
      end,
      `expected type '${argType}' at position ${position}, but got nothing`,
      code,
    );
  }
  if (INTEGER_ARG.test(norm)) {
    if (!/^-?\d+$/.test(text.trim())) {
      return sampleIssue(
        start,
        end,
        `failed to parse '${text}' as type 'integer' at position ${position}`,
        code,
      );
    }
    return undefined;
  }
  if (MSK4_ARG.test(norm)) {
    if (!/^[\d.]+(?:\/\d+)?$/.test(text.trim())) {
      return sampleIssue(
        start,
        end,
        `failed to parse '${text}' as type 'IPv4 mask' at position ${position}`,
        "sample-converter-args",
      );
    }
    return undefined;
  }
  if (MSK6_ARG.test(norm)) {
    if (!/^[\da-fA-F:.]+(?:\/\d+)?$/.test(text.trim())) {
      return sampleIssue(
        start,
        end,
        `failed to parse '${text}' as type 'IPv6 mask' at position ${position}`,
        "sample-converter-args",
      );
    }
    return undefined;
  }
  return undefined;
}

export function parseArgList(
  text: string,
  pos: number,
  spanStart: number,
  argTypes: string[],
  minArgs: number,
  missingCode: SampleDiagCode = "sample-fetch-args",
): ParsedArgList {
  pos = skipSpace(text, pos);
  if (pos >= text.length || text[pos] !== "(") {
    if (minArgs > 0) {
      const expected = argTypes[0] ?? "argument";
      return {
        args: [],
        end: pos,
        hadParens: false,
        error: sampleIssue(
          spanStart + pos,
          spanStart + pos + 1,
          `expected type '${expected}' at position 1, but got nothing`,
          missingCode,
        ),
      };
    }
    return { args: [], end: pos, hadParens: false };
  }

  const open = pos;
  pos++;
  const args: { text: string; start: number; end: number }[] = [];
  pos = skipSpace(text, pos);
  if (pos < text.length && text[pos] === ")") {
    if (minArgs > 0) {
      const expected = argTypes[0] ?? "argument";
      return {
        args: [],
        end: pos + 1,
        hadParens: true,
        error: sampleIssue(
          spanStart + open + 1,
          spanStart + pos,
          `expected type '${expected}' at position 1, but got nothing`,
          missingCode,
        ),
      };
    }
    return { args: [], end: pos + 1, hadParens: true };
  }

  let index = 0;
  while (true) {
    const parsed = parseOneArg(text, pos);
    if ("error" in parsed) {
      return { args, end: pos, hadParens: true, error: parsed.error };
    }
    pos = skipSpace(text, parsed.end);
    if (!parsed.arg && pos >= text.length) {
      return {
        args,
        end: pos,
        hadParens: true,
        error: sampleIssue(
          spanStart + open,
          spanStart + text.length,
          "expected ')'",
          "sample-syntax",
        ),
      };
    }
    const argType = argTypes[Math.min(index, argTypes.length - 1)] ?? "string";
    const argIssue = validateArgValue(
      argType,
      parsed.arg,
      spanStart + parsed.start,
      spanStart + parsed.end,
      index + 1,
      missingCode,
    );
    if (argIssue) {
      return { args, end: parsed.end, hadParens: true, error: argIssue };
    }
    args.push({ text: parsed.arg, start: spanStart + parsed.start, end: spanStart + parsed.end });
    index++;
    pos = skipSpace(text, parsed.end);
    if (pos >= text.length) {
      return {
        args,
        end: pos,
        hadParens: true,
        error: sampleIssue(
          spanStart + open,
          spanStart + text.length,
          "expected ')'",
          "sample-syntax",
        ),
      };
    }
    if (text[pos] === ")") {
      if (index < minArgs) {
        const expected = argTypes[index] ?? "argument";
        return {
          args,
          end: pos + 1,
          hadParens: true,
          error: sampleIssue(
            spanStart + pos,
            spanStart + pos + 1,
            `missing arguments (got ${index}/${minArgs}), type '${expected}' expected`,
            missingCode,
          ),
        };
      }
      return { args, end: pos + 1, hadParens: true };
    }
    pos++;
    pos = skipSpace(text, pos);
  }
}

export function sampleMinArgs(spec: SampleFunction, name: string, fallback = 0): number {
  void name;
  if (spec.min_args !== undefined && spec.min_args !== null) {
    return spec.min_args;
  }
  return fallback;
}

export function sampleMaxArgs(spec: SampleFunction): number {
  if (spec.max_args !== undefined && spec.max_args !== null) {
    return spec.max_args;
  }
  return spec.args.length;
}

function consumeQuotedChar(
  text: string,
  index: number,
  squote: boolean,
  dquote: boolean,
): { index: number; squote: boolean; dquote: boolean; quoted: boolean } {
  const ch = text[index];
  if (dquote && ch === "\\" && index + 1 < text.length) {
    return { index: index + 1, squote, dquote, quoted: true };
  }
  if (ch === '"' && !squote) {
    return { index, squote, dquote: !dquote, quoted: true };
  }
  if (ch === "'" && !dquote) {
    return { index, squote: !squote, dquote, quoted: true };
  }
  return { index, squote, dquote, quoted: squote || dquote };
}

export function findExprEnd(text: string, openParen: number): number {
  let depth = 0;
  let squote = false;
  let dquote = false;
  for (let i = openParen; i < text.length; i++) {
    const next = consumeQuotedChar(text, i, squote, dquote);
    i = next.index;
    squote = next.squote;
    dquote = next.dquote;
    if (next.quoted) {
      continue;
    }
    const ch = text[i];
    if (ch === "(") {
      depth++;
    } else if (ch === ")") {
      depth--;
      if (depth === 0) {
        return i + 1;
      }
    }
  }
  return text.length;
}

/** True when `pos` lies inside a single- or double-quoted span in `text`. */
export function isInsideQuotedString(text: string, pos: number): boolean {
  let squote = false;
  let dquote = false;
  for (let i = 0; i < pos; i += 1) {
    const next = consumeQuotedChar(text, i, squote, dquote);
    i = next.index;
    squote = next.squote;
    dquote = next.dquote;
  }
  return squote || dquote;
}

function findClosingPair(
  lineText: string,
  open: number,
  openChar: string,
  closeChar: string,
): number {
  let depth = 0;
  let squote = false;
  let dquote = false;
  for (let i = open; i < lineText.length; i++) {
    const next = consumeQuotedChar(lineText, i, squote, dquote);
    i = next.index;
    squote = next.squote;
    dquote = next.dquote;
    if (next.quoted) {
      continue;
    }
    const ch = lineText[i];
    if (ch === openChar) {
      depth++;
    } else if (ch === closeChar) {
      depth--;
      if (depth === 0) {
        return i;
      }
    }
  }
  return -1;
}

export function findClosingBrace(lineText: string, open: number): number {
  return findClosingPair(lineText, open, "{", "}");
}

export function findClosingSquareBracket(lineText: string, open: number): number {
  return findClosingPair(lineText, open, "[", "]");
}
