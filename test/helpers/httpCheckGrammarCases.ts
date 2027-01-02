import { readFileSync } from "node:fs";
import { join } from "node:path";

export type HttpCheckGrammarCase = [id: number, suffix: string, code: string, target: string];

export const HTTP_CHECK_GRAMMAR_CASES = JSON.parse(
  readFileSync(join(__dirname, "..", "fixtures", "http-check-send-expect-cases.json"), "utf8"),
) as HttpCheckGrammarCase[];

export const HTTP_CHECK_GRAMMAR_BASE =
  "defaults\n mode http\n timeout client 1s\n timeout server 1s\n timeout connect 1s\nfrontend f\n bind :1234\nbackend b\n option httpchk\n http-check ";

export function httpCheckGrammarConfig(suffix: string): string {
  return `${HTTP_CHECK_GRAMMAR_BASE}${suffix}\n`;
}

export function httpCheckGrammarLine(suffix: string): string {
  return ` http-check ${suffix}`;
}
