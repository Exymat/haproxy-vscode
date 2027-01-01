/** Version and edition notes are plain text, including in external packs. */
import { lifecycle, lifecycleText } from "../language/lifecycle";
import { escapeMarkdownText } from "./markdown";
import type { HoverContext } from "./types";

export function lifecycleExtras(hc: HoverContext, group: string, name: string): string[] {
  const info = lifecycle(hc.schema, group, name);
  if (info?.sections && !info.sections.includes(hc.ctx.line.section ?? "")) return [];
  const text = lifecycleText(hc.schema, info);
  return text ? [escapeMarkdownText(text)] : [];
}
