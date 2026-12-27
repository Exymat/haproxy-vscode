/** Builds an on-disk version pack so core tests can load versions the core does not ship. */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { MockExtension, setMockExtensions } from "../__mocks__/vscode";

export const FIXTURE_PACK_ID = "Exymat.fixture-pack";
/** A directive that only the fixture pack's schemas define. */
export const FIXTURE_KEYWORD = "fixture-pack-keyword";

const coreRoot = join(__dirname, "..", "..");

export interface VersionPackFixture {
  root: string;
  extension: MockExtension;
  cleanup: () => void;
}

interface VersionPackFixtureOptions {
  versions?: readonly string[];
  sections?: readonly string[];
  apiVersion?: unknown;
  id?: string;
}

interface SchemaLike {
  version: string;
  keywords: Record<string, unknown>;
  sections: Record<string, string[] | { keywords?: string[] }>;
}

function readCore(relative: string): string {
  return readFileSync(join(coreRoot, relative), "utf-8");
}

/** Clones the bundled 3.4 artifacts under each requested ID and adds one new keyword. */
export function createVersionPackFixture(
  options: VersionPackFixtureOptions = {},
): VersionPackFixture {
  const versions = options.versions ?? ["2.4", "3.3", "3.3r1", "3.5", "3.6-dev"];
  const root = mkdtempSync(join(tmpdir(), "haproxy-version-pack-"));
  mkdirSync(join(root, "schemas"));
  mkdirSync(join(root, "syntaxes"));
  const schema = JSON.parse(readCore("schemas/haproxy-3.4.schema.json")) as SchemaLike;
  const language = JSON.parse(readCore("schemas/haproxy-3.4.language.json")) as SchemaLike;
  const grammar = readCore("syntaxes/haproxy-3.4.tmLanguage.json");
  schema.keywords[FIXTURE_KEYWORD] = {
    ...(schema.keywords.maxconn as Record<string, unknown>),
    name: FIXTURE_KEYWORD,
  };
  const globalSection = schema.sections.global;
  (Array.isArray(globalSection) ? globalSection : (globalSection.keywords ?? [])).push(
    FIXTURE_KEYWORD,
  );
  for (const version of versions) {
    writeFileSync(
      join(root, "schemas", `haproxy-${version}.schema.json`),
      JSON.stringify({ ...schema, version }),
    );
    writeFileSync(
      join(root, "schemas", `haproxy-${version}.language.json`),
      JSON.stringify({ ...language, version }),
    );
    writeFileSync(join(root, "syntaxes", `haproxy-${version}.tmLanguage.json`), grammar);
  }
  return {
    root,
    extension: {
      id: options.id ?? FIXTURE_PACK_ID,
      extensionPath: root,
      packageJSON: {
        version: "0.0.1",
        haproxyVersionPack: {
          apiVersion: "apiVersion" in options ? options.apiVersion : 1,
          versions,
          sections: options.sections ?? ["fixture-section"],
        },
      },
    },
    cleanup: () => rmSync(root, { recursive: true, force: true }),
  };
}

export function installVersionPack(...fixtures: VersionPackFixture[]): void {
  setMockExtensions(fixtures.map((fixture) => fixture.extension));
}
