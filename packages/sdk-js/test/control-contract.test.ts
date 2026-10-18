import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseErrorBody } from "../src/errors.ts";
import { KEY_KINDS, KEY_STATUSES, PROJECT_STATUSES, PROJECT_TIERS } from "../src/control/types.ts";
import {
  parseAudit,
  parseKey,
  parseOrg,
  parsePage,
  parseProject,
  parseTransition,
} from "../src/control/parse.ts";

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

const ORG = { id: "org_1", name: "Acme", plan: "free", created_at: 1 };
const PROJECT = {
  id: "p1",
  org_id: "org_1",
  ref: "abcdefghij0123456789",
  name: "Proj",
  region: "eu-central-1",
  tier: "S",
  lifecycle: "active",
  generation: 1,
  created_at: 1,
  updated_at: 2,
};
const KEY = {
  id: "k1",
  project_id: "p1",
  kind: "secret",
  name: "default",
  status: "active",
  created_at: 1,
  grace_until: null,
  last_used_at: null,
};
const AUDIT_REQUIRED = { actor: "a", action: "org.create", target: "org_1", at: 5 };
const AUDIT_FULL = { ...AUDIT_REQUIRED, from: "provisioning", to: "active" };

function sortedKeys(value: object): string[] {
  return Object.keys(value).sort();
}

await describe("control-plane wire contract (SRS 11.2)", async () => {
  await it("fr_dx_002__parser_field_sets_match_the_shared_contract", () => {
    const { resources } = loadContract();
    assert.deepEqual(sortedKeys(parseOrg(ORG)), [...resources["org"]!.fields].sort());
    assert.deepEqual(sortedKeys(parseProject(PROJECT)), [...resources["project"]!.fields].sort());
    assert.deepEqual(sortedKeys(parseKey(KEY)), [...resources["key"]!.fields].sort());
    assert.deepEqual(sortedKeys(parseAudit(AUDIT_FULL)), [...resources["audit"]!.fields].sort());
    assert.deepEqual(
      sortedKeys(parseTransition({ project: PROJECT, changed: false })),
      [...resources["transition"]!.fields].sort(),
    );
    assert.deepEqual(
      sortedKeys(parsePage({ items: [ORG], next_cursor: null }, parseOrg)),
      [...resources["list"]!.fields].sort(),
    );
  });

  await it("fr_dx_002__optional_audit_fields_are_omitted_when_absent", () => {
    const { resources } = loadContract();
    assert.deepEqual(
      sortedKeys(parseAudit(AUDIT_REQUIRED)),
      [...resources["audit"]!.required].sort(),
    );
  });

  await it("fr_dx_002__enums_match_the_shared_contract", () => {
    const { enums } = loadContract();
    assert.deepEqual([...PROJECT_TIERS], enums["tier"]);
    assert.deepEqual([...PROJECT_STATUSES], enums["lifecycle"]);
    assert.deepEqual([...KEY_KINDS], enums["key_kind"]);
    assert.deepEqual([...KEY_STATUSES], enums["key_status"]);
  });

  await it("fr_dx_002__error_envelope_uses_snake_case_request_id", () => {
    const { resources } = loadContract();
    const error = parseErrorBody(
      {
        error: { code: "control.conflict", message: "nope", request_id: "req_x", retryable: true },
      },
      "req_fallback",
    );
    assert.equal(error.code, "control.conflict");
    assert.equal(error.requestId, "req_x");
    assert.ok(error.retryable);
    assert.ok(resources["error"]!.required.includes("request_id"));
  });
});
