import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { InputError } from "../src/errors.ts";
import { beginRotation, createRecord, isUsable, revoke } from "../src/key-lifecycle.ts";
import type { KeyRecord } from "../src/key-lifecycle.ts";

const NOW = 1_760_000_000_000;
const HOUR = 3_600_000;

function makeRecord(): KeyRecord {
  return createRecord(
    { id: "key_01", projectId: "abcdefghij1234567890", kind: "secret", name: "backend" },
    NOW,
  );
}

function assertInvalid(fn: () => unknown, hint: string): void {
  assert.throws(fn, (error: unknown) => error instanceof InputError, hint);
}

await describe("control-plane key lifecycle (FR-API-011)", async () => {
  await it("fr_api_011__create_validates_inputs_and_defaults", () => {
    const record = makeRecord();
    assert.equal(record.status, "active");
    assert.equal(record.graceUntil, null);
    assert.equal(record.lastUsedAt, null);
    assert.equal(record.createdAt, NOW);
  });

  await it("fr_api_011__create_rejects_matrix", () => {
    assertInvalid(() => createRecord(null as unknown as Record<string, unknown>, NOW), "null");
    assertInvalid(
      () => createRecord({ id: "", projectId: "p", kind: "secret", name: "n" }, NOW),
      "id",
    );
    assertInvalid(
      () => createRecord({ id: "k", projectId: "p", kind: "bearer", name: "n" }, NOW),
      "kind",
    );
    assertInvalid(
      () => createRecord({ id: "k", projectId: "p", kind: "secret", name: "" }, NOW),
      "name",
    );
    assertInvalid(
      () => createRecord({ id: "k", projectId: "p", kind: "secret", name: "n" }, -1),
      "time",
    );
  });

  await it("fr_api_011__rotation_opens_bounded_grace_window", () => {
    const before = makeRecord();
    const rotated = beginRotation(before, NOW, 24 * HOUR);
    assert.equal(rotated.status, "retiring");
    assert.equal(rotated.graceUntil, NOW + 24 * HOUR);
    // Immutability: the input record is untouched.
    assert.equal(before.status, "active");
    assert.equal(before.graceUntil, null);
  });

  await it("fr_api_011__rotation_rejects_bad_windows_and_double_rotation", () => {
    const active = makeRecord();
    for (const grace of [0, -1, 1.5, 31 * 24 * HOUR, "day", null]) {
      assertInvalid(() => beginRotation(active, NOW, grace), JSON.stringify(grace));
    }
    const retiring = beginRotation(active, NOW, HOUR);
    assertInvalid(() => beginRotation(retiring, NOW, HOUR), "double rotation");
    assertInvalid(() => beginRotation(revoke(active), NOW, HOUR), "rotate revoked");
  });

  await it("fr_api_011__usability_matrix_with_grace", () => {
    const active = makeRecord();
    assert.equal(isUsable(active, NOW), true);
    const retiring = beginRotation(active, NOW, 2 * HOUR);
    assert.equal(isUsable(retiring, NOW + HOUR), true);
    assert.equal(isUsable(retiring, NOW + 2 * HOUR), true);
    assert.equal(isUsable(retiring, NOW + 2 * HOUR + 1), false);
    assert.equal(isUsable(revoke(active), NOW), false);
    assertInvalid(() => isUsable(active, Number.NaN), "bad clock");
  });

  await it("fr_api_011__revoke_is_idempotent", () => {
    const revoked = revoke(makeRecord());
    assert.equal(revoked.status, "revoked");
    assert.equal(revoked.graceUntil, null);
    assert.equal(revoke(revoked).status, "revoked");
  });
});
