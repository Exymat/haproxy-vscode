/** Resolves defaults parents as section headers are encountered in load order. */
import { defaultsSectionName, ParsedSectionHeader } from "../language/sectionUtils";
import { symbolStringSet } from "../schema/symbols";
import { HaproxySchema } from "../schema/types";

export class DefaultsInheritance<T> {
  private readonly defaultsSection: string;
  private readonly proxySections: ReadonlySet<string>;
  private readonly named = new Map<string, T | undefined>();
  private latest: T | undefined;

  constructor(schema: HaproxySchema) {
    this.defaultsSection = defaultsSectionName(schema);
    this.proxySections = symbolStringSet(schema, "proxy_sections");
  }

  parentFor(header: ParsedSectionHeader): T | undefined {
    if (header.fromIndex >= 0) {
      return header.profileName ? this.named.get(header.profileName) : undefined;
    }
    return this.proxySections.has(header.sectionType) ? this.latest : undefined;
  }

  hasNamed(name: string): boolean {
    return this.named.has(name);
  }

  add(header: ParsedSectionHeader, section: T): void {
    if (header.sectionType !== this.defaultsSection) {
      return;
    }
    this.latest = section;
    if (header.name) {
      // Reusing a name is legal until a proxy refers to it explicitly.
      this.named.set(header.name, this.named.has(header.name) ? undefined : section);
    }
  }
}
