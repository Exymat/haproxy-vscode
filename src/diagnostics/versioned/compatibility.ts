/** Temporary branches inside diagnostics that otherwise survive an EOL. */

import { type HaproxyVersionRange, versionInRange } from "../haproxyVersion";

export const DEPRECATED_PROGRAM_VERSIONS = { from: "3.1", until: "3.2" };
export const UNUSED_EXPERIMENTAL_FLAG_VERSIONS = { from: "3.3" };

// Windows start at the release that introduced the behaviour, even when it is not an
// LTS, because version packs add the releases in between.
// Each ID is independently checked by versionedRulesOutsideSupport. Delete the
// matching branch and this entry together when no supported artifact needs it.
const exceptions = {
  "dynamic-use-backend-stops-switching": { before: "3.4" },
  "duplicate-server-explicit-id-allowed": { before: "3.1" },
  "duplicate-server-explicit-id-warning": { from: "3.1", before: "3.3" },
  "empty-argument-warning": { from: "3.2", before: "3.3" },
  "mailers-native-deprecation": { from: "3.1", until: "3.2" },
  // 2.8.35 has the cap, 2.9.15 does not, and every release from 3.0 does.
  "maxpollevents-cap-backport": { from: "2.8", until: "2.8" },
  "program-section-expose-deprecated": DEPRECATED_PROGRAM_VERSIONS,
  "proxy-name-collision-warning": { from: "3.1", before: "3.3" },
} satisfies Record<string, HaproxyVersionRange>;

export function legacyApplies(version: string, id: keyof typeof exceptions): boolean {
  return versionInRange(version, exceptions[id]);
}

// These guards can be retired once every supported version has the feature.
const featureSince = {
  "proxy-name-collision": "3.1",
  "experimental-rhttp": "2.9",
  "experimental-acme": "3.2",
  "experimental-quic-server": "3.3",
  "experimental-qmux": "3.4",
  "maxpollevents-cap": "3.0",
  "stick-counters-cap": "3.3",
};

export function supportsFeature(version: string, id: keyof typeof featureSince): boolean {
  return versionInRange(version, { from: featureSince[id] });
}

export const COMPATIBILITY_WINDOWS = [
  ...Object.entries(exceptions).map(([id, appliesTo]) => ({ id, appliesTo })),
  ...Object.entries(featureSince).map(([id, before]) => ({
    id: `${id}-guard`,
    appliesTo: { before },
  })),
];
