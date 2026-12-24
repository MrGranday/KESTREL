/**
 * Synthetic tenant fixtures — docs/standards/TESTING.md §4 + SECURITY §13.2.
 *
 * Every value is fake (`test-` flavoured where visible) for one reason:
 * production data must NEVER appear in tests. API-key-shaped strings are
 * clearly synthetic (`sb_publishable_test_…`) and must never be mistaken
 * for real credentials — they carry no authority anywhere.
 *
 * Each factory takes an {@link Rng} so suites are deterministic per seed
 * and isolated per RNG instance (no shared mutable state).
 */

import type { Rng } from "./random.ts";

export interface FixtureOrg {
  readonly id: string;
  readonly name: string;
}

export interface FixtureProject {
  /** 20-char lowercase alphanumeric public ref (ARCH §9 shape). */
  readonly ref: string;
  readonly name: string;
  readonly orgId: string;
}

export interface FixtureKeys {
  readonly publishable: string;
  readonly secret: string;
}

export interface FixtureTenant {
  readonly org: FixtureOrg;
  readonly project: FixtureProject;
  readonly keys: FixtureKeys;
}

function keySuffix(rng: Rng): string {
  return `test_${rng.slug(16)}`;
}

/** Synthetic publishable key (no authority; test-only shape). */
export function makePublishableKey(rng: Rng): string {
  return `sb_publishable_${keySuffix(rng)}`;
}

/** Synthetic secret key (no authority; never leaves the test process). */
export function makeSecretKey(rng: Rng): string {
  return `sb_secret_${keySuffix(rng)}`;
}

/** One isolated tenant: org + project (scoped to the org) + key pair. */
export function makeTenant(rng: Rng, orgName = "test-org"): FixtureTenant {
  const org: FixtureOrg = { id: `org_${rng.slug(8)}`, name: orgName };
  const project: FixtureProject = {
    ref: rng.slug(20),
    name: `${orgName}-project`,
    orgId: org.id,
  };
  const keys: FixtureKeys = {
    publishable: makePublishableKey(rng),
    secret: makeSecretKey(rng),
  };
  return { org, project, keys };
}
