/**
 * Control-plane wire contract (SRS §11.2) — asserted against the shared
 * fixture `packages/schemas/control-plane.json`, which the admin SDK
 * (`packages/sdk-js/src/control`) also asserts. If the DTO mappers here or the
 * SDK parsers drift from the fixture, one of the two suites fails.
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { toAudit, toKey, toList, toOrg, toProject } from "../src/dto.ts";
import { PROJECT_TIERS } from "../src/store.ts";
import type { AuditRecord, OrgRecord, StoredProject } from "../src/store.ts";
import { PROJECT_STATUSES } from "../src/project-lifecycle.ts";
import { KEY_STATUSES } from "../src/key-lifecycle.ts";
import type { KeyRecord } from "../src/key-lifecycle.ts";
import { API_KEY_KINDS } from "../src/keys.ts";
import { parseProjectRef } from "../src/refs.ts";

interface ResourceContract {
  readonly fields: string[];
  readonly required: string[];
}
interface Contract {
  readonly resources: Record<string, ResourceContract>;
  readonly enums: Record<string, string[]>;
}

function loadContract(): Contract {
  const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
  const raw = readFileSync(join(root, "packages", "schemas", "control-plane.json"), "utf8");
  const parsed = JSON.parse(raw) as Partial<Contract>;
  if (!parsed.resources || !parsed.enums) {
    throw new Error("control-plane contract missing resources/enums");
  }
  return { resources: parsed.resources, enums: parsed.enums };
}

const ORG: OrgRecord = { id: "org_1", name: "Acme", plan: "free", createdAt: 1 };
const PROJECT: StoredProject = {
  id: "p1",
  orgId: "org_1",
  name: "Proj",
  status: "active",
  createdAt: 1,
  updatedAt: 2,
  ref: parseProjectRef("abcdefghij0123456789"),
  region: "eu-central-1",
  tier: "S",
  generation: 1,
};
const KEY: KeyRecord = {
  id: "k1",
  projectId: "p1",
  kind: "secret",
  name: "default",
  status: "active",
  createdAt: 1,
  graceUntil: null,
  lastUsedAt: null,
};
const AUDIT: AuditRecord = {
  actor: "a",
  action: "project.transition",
  target: PROJECT.ref,
  at: 5,
  from: "provisioning",
  to: "active",
};

function sortedKeys(value: object): string[] {
  return Object.keys(value).sort();
}

await describe("control-plane wire contract (SRS 11.2)", async () => {
  await it("fr_dx_002__dto_field_sets_match_the_shared_contract", () => {
    const { resources } = loadContract();
    assert.deepEqual(sortedKeys(toOrg(ORG)), [...resources["org"]!.fields].sort());
    assert.deepEqual(sortedKeys(toProject(PROJECT)), [...resources["project"]!.fields].sort());
    assert.deepEqual(sortedKeys(toKey(KEY)), [...resources["key"]!.fields].sort());
    assert.deepEqual(sortedKeys(toAudit(AUDIT)), [...resources["audit"]!.fields].sort());
    assert.deepEqual(
      sortedKeys(toList({ items: [ORG], nextCursor: null }, toOrg, (id) => id)),
      [...resources["list"]!.fields].sort(),
    );
    assert.deepEqual(
      sortedKeys({ project: toProject(PROJECT), changed: false }),
      [...resources["transition"]!.fields].sort(),
    );
  });

  await it("fr_dx_002__optional_audit_fields_are_absent_by_default", () => {
    const { resources } = loadContract();
    const minimal: AuditRecord = { actor: "a", action: "org.create", target: "org_1", at: 1 };
    assert.deepEqual(sortedKeys(toAudit(minimal)), [...resources["audit"]!.required].sort());
  });

  await it("fr_dx_002__dto_enums_match_the_shared_contract", () => {
    const { enums } = loadContract();
    assert.deepEqual([...PROJECT_TIERS], enums["tier"]);
    assert.deepEqual([...PROJECT_STATUSES], enums["lifecycle"]);
    assert.deepEqual([...API_KEY_KINDS], enums["key_kind"]);
    assert.deepEqual([...KEY_STATUSES], enums["key_status"]);
  });
});
