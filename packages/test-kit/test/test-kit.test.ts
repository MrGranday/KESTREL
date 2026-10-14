import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { FakeClock, FIXED_START_MS } from "../src/clock.ts";
import { makeSecretKey, makeTenant } from "../src/fixtures.ts";
import { mulberry32 } from "../src/random.ts";

await describe("test-kit determinism + isolation", async () => {
  await it("same_seed_same_sequence", () => {
    const a = mulberry32(7);
    const b = mulberry32(7);
    assert.deepEqual([a.slug(20), a.int(1000)], [b.slug(20), b.int(1000)]);
  });

  await it("different_seeds_and_instances_diverge", () => {
    const a = mulberry32(1).slug(20);
    const b = mulberry32(2).slug(20);
    assert.notEqual(a, b);
    const rng = mulberry32(1);
    assert.notEqual(rng.slug(20), rng.slug(20));
  });

  await it("rng_rejects_bad_inputs_fail_closed", () => {
    assert.throws(() => mulberry32(1.5), Error);
    const rng = mulberry32(1);
    for (const bad of [0, -1, 1.5]) {
      assert.throws(() => rng.int(bad), Error, String(bad));
      assert.throws(() => rng.slug(bad), Error, String(bad));
    }
  });

  await it("tenants_are_shaped_and_scoped", () => {
    const tenant = makeTenant(mulberry32(42));
    assert.match(tenant.project.ref, /^[a-z0-9]{20}$/);
    assert.equal(tenant.project.orgId, tenant.org.id);
    assert.ok(tenant.keys.publishable.startsWith("sb_publishable_test_"));
    assert.ok(tenant.keys.secret.startsWith("sb_secret_test_"));
    assert.notEqual(tenant.keys.publishable, tenant.keys.secret);
    const other = makeTenant(mulberry32(43));
    assert.notEqual(tenant.project.ref, other.project.ref);
  });

  await it("synthetic_keys_look_synthetic", () => {
    const key = makeSecretKey(mulberry32(9));
    assert.ok(key.includes("_test_"), `must be visibly fake: ${key}`);
  });

  await it("fake_clock_advances_monotonically", () => {
    const clock = new FakeClock();
    assert.equal(clock.now(), FIXED_START_MS);
    clock.advance(500);
    assert.equal(clock.now(), FIXED_START_MS + 500);
    assert.throws(() => clock.advance(-1), Error);
    assert.throws(() => new FakeClock(-1), Error);
  });
});
