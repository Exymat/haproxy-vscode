/** Version and edition facts are scoped to a directive or one syntax group. */
import { versionInRange } from "../diagnostics/haproxyVersion";
import type { Lifecycle } from "../schema/metadata.generated";
import type { HaproxySchema } from "../schema/types";

export function lifecycle(
  schema: HaproxySchema,
  group: string,
  name: string,
): Lifecycle | undefined {
  const entries = schema.validation_rules?.lifecycle?.[group];
  if (entries && Object.hasOwn(entries, name)) return entries[name];
  // Directive matching can also return a section name or a complete filter keyword.
  if (group === "keywords") {
    if (name.startsWith("filter ")) return lifecycle(schema, "filters", name.slice(7));
    return lifecycle(schema, "sections", name);
  }
  return undefined;
}

export function removed(schema: HaproxySchema, info: Lifecycle | undefined): boolean {
  return !!info?.removed_since && versionInRange(schema.version, { from: info.removed_since });
}

export function lifecycleText(schema: HaproxySchema, info: Lifecycle | undefined): string {
  if (!info) return "";
  const parts: string[] = [];
  if (info.enterprise_only) parts.push("Available in HAProxy Enterprise for this release.");
  if (info.introduced_since)
    parts.push(
      "Introduced in HAProxy " +
        (info.enterprise_only ? "Community " : "") +
        info.introduced_since +
        ".",
    );
  else if (info.first_seen)
    parts.push("First seen in the HAProxy " + info.first_seen + " profile.");
  if (
    info.deprecated ||
    (info.deprecated_since && versionInRange(schema.version, { from: info.deprecated_since }))
  )
    parts.push(
      info.deprecated_since
        ? "Deprecated since HAProxy " + info.deprecated_since + "."
        : "Deprecated.",
    );
  if (info.removed_since)
    parts.push(
      (removed(schema, info) ? "Removed in HAProxy " : "Scheduled for removal in HAProxy ") +
        info.removed_since +
        ".",
    );
  addExperimentalNotes(parts, schema, info);
  if (info.deprecated || removed(schema, info)) {
    if (info.message) parts.push(info.message);
    if (info.replacement && !info.message?.includes(info.replacement.keyword))
      parts.push("Use '" + info.replacement.keyword + "' instead.");
  }
  return parts.join(" ");
}

function addExperimentalNotes(parts: string[], schema: HaproxySchema, info: Lifecycle) {
  if (info.required_flags?.length) {
    parts.push(
      "Experimental" +
        (info.experimental_since ? " since HAProxy " + info.experimental_since : "") +
        ". Requires " +
        info.required_flags.join(", ") +
        ".",
    );
  }
  if (info.stable_since && versionInRange(schema.version, { from: info.stable_since }))
    parts.push("Stable since HAProxy " + info.stable_since + ".");
}

export function availabilityHint(
  schema: HaproxySchema,
  group: string,
  name: string,
  fallback: string,
): string {
  let info = lifecycle(schema, group, name);
  // An unmatched directive can include its arguments in the parser's candidate.
  while (!info && group === "keywords" && name.includes(" ")) {
    name = name.slice(0, name.lastIndexOf(" "));
    info = lifecycle(schema, group, name);
  }
  const enterprise = info?.enterprise_only && !schema.version.endsWith("r1");
  if (info?.introduced_since && versionInRange(schema.version, { before: info.introduced_since }))
    return (
      "'" +
      name +
      "' requires HAProxy " +
      info.introduced_since +
      " or later" +
      (enterprise ? " in Community. Available in HAProxy Enterprise for this release." : ".")
    );
  if (enterprise) return "'" + name + "' is available in HAProxy Enterprise for this release.";
  return info?.first_seen ? fallback + ". " + lifecycleText(schema, info) : fallback;
}

/** Read the selected profile once instead of rescanning every documentation string. */
export function indexLifecycle(
  schema: HaproxySchema,
  targets: Record<string, Set<string>>,
  include: (info: Lifecycle) => boolean,
): boolean {
  const catalog = schema.validation_rules?.lifecycle;
  if (!catalog) return false;
  for (const [group, entries] of Object.entries(catalog)) {
    const key = group.endsWith("_actions") ? "actions" : group;
    if (!Object.hasOwn(targets, key)) continue;
    for (const [name, info] of Object.entries(entries)) {
      if (include(info)) targets[key].add(name);
    }
  }
  return true;
}
