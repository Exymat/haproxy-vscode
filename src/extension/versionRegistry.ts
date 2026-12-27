/** Tracks HAProxy versions added by installed version packs, on top of the built-in LTS set. */
import { compareVersions, parseArtifactId } from "./versionId";

/** One pack's contribution. Artifact IDs look like `3.5`, `3.3r1`, or `3.6-dev`. */
export interface RegisteredVersionPack {
  id: string;
  rootPath: string;
  artifacts: readonly string[];
  sections: readonly string[];
}

const packs = new Map<string, RegisteredVersionPack>();
// Schema loading reaches this module from the standalone tooling bundle, so it
// keeps its own listeners instead of depending on a vscode.EventEmitter.
const changeListeners = new Set<() => void>();

let communityVersions: readonly string[] = [];
let hapeeVersions: readonly string[] = [];
let artifactRoots: ReadonlyMap<string, string> = new Map();
let sectionKeywords: ReadonlySet<string> = new Set();

export function onVersionPacksChanged(listener: () => void): { dispose: () => void } {
  changeListeners.add(listener);
  return { dispose: () => void changeListeners.delete(listener) };
}

function notifyChanged(): void {
  for (const listener of [...changeListeners]) {
    listener();
  }
}

function rebuild(): void {
  const roots = new Map<string, string>();
  const community: string[] = [];
  const hapee: string[] = [];
  const sections = new Set<string>();
  for (const pack of packs.values()) {
    for (const artifact of pack.artifacts) {
      const parsed = parseArtifactId(artifact);
      // The first pack to claim an artifact keeps it, so results do not depend on refreshes.
      if (!parsed || roots.has(artifact)) {
        continue;
      }
      roots.set(artifact, pack.rootPath);
      (parsed.hapee ? hapee : community).push(parsed.version);
    }
    for (const section of pack.sections) {
      sections.add(section.toLowerCase());
    }
  }
  artifactRoots = roots;
  communityVersions = community.sort(compareVersions);
  hapeeVersions = hapee.sort(compareVersions);
  sectionKeywords = sections;
}

function samePack(left: RegisteredVersionPack | undefined, right: RegisteredVersionPack): boolean {
  return (
    left !== undefined &&
    left.rootPath === right.rootPath &&
    left.artifacts.join() === right.artifacts.join() &&
    left.sections.join() === right.sections.join()
  );
}

/** Adds or replaces a pack. Returns false when nothing changed. */
export function setVersionPack(pack: RegisteredVersionPack): boolean {
  if (samePack(packs.get(pack.id), pack)) {
    return false;
  }
  packs.set(pack.id, pack);
  rebuild();
  notifyChanged();
  return true;
}

export function removeVersionPack(id: string): boolean {
  if (!packs.delete(id)) {
    return false;
  }
  rebuild();
  notifyChanged();
  return true;
}

export function clearVersionPacks(): void {
  packs.clear();
  rebuild();
}

export function registeredVersionPacks(): readonly RegisteredVersionPack[] {
  return [...packs.values()];
}

/** Community releases contributed by packs, excluding the built-in LTS set. */
export function packCommunityVersions(): readonly string[] {
  return communityVersions;
}

/** Releases for which a pack contributes an `r1` HAPEE artifact. */
export function packHapeeVersions(): readonly string[] {
  return hapeeVersions;
}

export function packSectionKeywords(): ReadonlySet<string> {
  return sectionKeywords;
}

/** Directory holding `schemas/` and `syntaxes/` for an artifact, or the core when no pack owns it. */
export function artifactRoot(coreRoot: string, artifactId: string): string {
  return artifactRoots.get(artifactId) ?? coreRoot;
}
