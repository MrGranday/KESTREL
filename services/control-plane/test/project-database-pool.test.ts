/**
 * Tier S warm database pool unit tests (P1-E02-T02) - no database.
 *
 * Proves the reserve/acquire lifecycle, ownership transfer (close only destroys
 * unclaimed databases), on-demand cold path, fail-closed capacity validation,
 * and that a reservation is never leaked when provisioning fails.
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { InputError } from "../src/errors.ts";
import { TierSWarmDatabasePool } from "../src/project-database-pool.ts";
import type { ProjectDatabaseProvisioner, ProvisionedDatabase } from "../src/project-database.ts";

function assertInputError(fn: () => unknown, hint: string): void {
  assert.throws(
    fn,
    (error: unknown) => error instanceof InputError && error.code === "control.bad_request",
    hint,
  );
}

function refFactory(): () => string {
  let n = 0;
  return () => `r${(n += 1).toString().padStart(19, "0")}`;
}

interface Recorder {
  provisioned: string[];
  destroyed: string[];
}

function fakeProvisioner(rec: Recorder, failOn?: string): ProjectDatabaseProvisioner {
  return {
    provision(ref: unknown): Promise<ProvisionedDatabase> {
      const name = String(ref);
      if (name === failOn) {
        return Promise.reject(new Error("provision failed"));
      }
      rec.provisioned.push(name);
      return Promise.resolve({ name: `kestrel_project_${name}`, created: true });
    },
    destroy(ref: unknown): Promise<void> {
      rec.destroyed.push(String(ref));
      return Promise.resolve();
    },
  };
}

function makePool(rec: Recorder, capacity: number, failOn?: string): TierSWarmDatabasePool {
  return new TierSWarmDatabasePool({
    provisioner: fakeProvisioner(rec, failOn),
    reserveRef: refFactory(),
    capacity,
  });
}

await describe("tier S warm database pool (P1-E02-T02)", async () => {
  await it("p1_e02_t02__capacity_defaults_and_validates", () => {
    const rec: Recorder = { provisioned: [], destroyed: [] };
    assert.equal(makePool(rec, 3).capacity, 3);
    assert.equal(
      new TierSWarmDatabasePool({
        provisioner: fakeProvisioner(rec),
        reserveRef: refFactory(),
      }).capacity,
      2,
    );
    assert.equal(makePool(rec, 0).capacity, 0);
    for (const bad of [-1, 1.5, 1001, Number.NaN]) {
      assertInputError(() => makePool(rec, bad), `capacity ${bad}`);
    }
  });

  await it("p1_e02_t02__warm_fills_the_reserve_and_is_idempotent", async () => {
    const rec: Recorder = { provisioned: [], destroyed: [] };
    const pool = makePool(rec, 2);
    assert.equal(pool.ready(), 0);
    await pool.warm();
    assert.equal(pool.ready(), 2);
    assert.equal(rec.provisioned.length, 2);
    await pool.warm();
    assert.equal(pool.ready(), 2);
    assert.equal(rec.provisioned.length, 2);
  });

  await it("p1_e02_t02__acquire_hands_out_a_warm_database", async () => {
    const rec: Recorder = { provisioned: [], destroyed: [] };
    const pool = makePool(rec, 2);
    await pool.warm();
    const lease = await pool.acquire();
    assert.equal(lease.warm, true);
    assert.ok(rec.provisioned.includes(lease.ref));
    assert.equal(pool.ready(), 1);
  });

  await it("p1_e02_t02__acquire_from_empty_pool_uses_the_cold_path", async () => {
    const rec: Recorder = { provisioned: [], destroyed: [] };
    const pool = makePool(rec, 2);
    const lease = await pool.acquire();
    assert.equal(lease.warm, false);
    assert.deepEqual(rec.provisioned, [lease.ref]);
    assert.equal(pool.ready(), 0);
  });

  await it("p1_e02_t02__close_only_destroys_unclaimed_reservations", async () => {
    const rec: Recorder = { provisioned: [], destroyed: [] };
    const pool = makePool(rec, 3);
    await pool.warm();
    const claimed = await pool.acquire();
    await pool.close();
    assert.equal(rec.destroyed.includes(claimed.ref), false);
    assert.equal(rec.destroyed.length, 2);
  });

  await it("p1_e02_t02__operations_fail_closed_after_close", async () => {
    const rec: Recorder = { provisioned: [], destroyed: [] };
    const pool = makePool(rec, 1);
    await pool.warm();
    await pool.close();
    await assert.rejects(pool.warm(), (e: unknown) => e instanceof InputError);
    await assert.rejects(pool.acquire(), (e: unknown) => e instanceof InputError);
  });

  await it("p1_e02_t02__skips_duplicate_reserved_refs", async () => {
    const rec: Recorder = { provisioned: [], destroyed: [] };
    let n = 0;
    const pool = new TierSWarmDatabasePool({
      provisioner: fakeProvisioner(rec),
      reserveRef: () => {
        n += 1;
        return n <= 2 ? `r${"0".repeat(19)}` : `r${n.toString().padStart(19, "0")}`;
      },
      capacity: 2,
    });
    await pool.warm();
    assert.equal(pool.ready(), 2);
    assert.equal(new Set(rec.provisioned).size, 2);
  });

  await it("p1_e02_t02__discard_destroys_a_claimed_database_once", async () => {
    const rec: Recorder = { provisioned: [], destroyed: [] };
    const pool = makePool(rec, 1);
    await pool.warm();
    const lease = await pool.acquire();
    await pool.discard(lease.ref);
    assert.deepEqual(rec.destroyed, [lease.ref]);
    await assert.rejects(pool.discard(lease.ref), (e: unknown) => e instanceof InputError);
    await assert.rejects(pool.discard("not-a-ref"), (e: unknown) => e instanceof InputError);
  });

  await it("p1_e02_t02__concurrent_warm_calls_do_not_overfill_the_reserve", async () => {
    const rec: Recorder = { provisioned: [], destroyed: [] };
    let release: (() => void) | undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const provisioner: ProjectDatabaseProvisioner = {
      async provision(ref: unknown): Promise<ProvisionedDatabase> {
        rec.provisioned.push(String(ref));
        await gate;
        return { name: `kestrel_project_${String(ref)}`, created: true };
      },
      destroy(ref: unknown): Promise<void> {
        rec.destroyed.push(String(ref));
        return Promise.resolve();
      },
    };
    const pool = new TierSWarmDatabasePool({
      provisioner,
      reserveRef: refFactory(),
      capacity: 2,
    });
    const warmA = pool.warm();
    const warmB = pool.warm();
    release?.();
    await Promise.all([warmA, warmB]);
    assert.equal(pool.ready(), 2);
    assert.equal(rec.provisioned.length, 2);
    await pool.close();
  });

  await it("p1_e02_t02__closing_during_reservation_leaves_no_database", async () => {
    const rec: Recorder = { provisioned: [], destroyed: [] };
    let release: (() => void) | undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const provisioner: ProjectDatabaseProvisioner = {
      async provision(ref: unknown): Promise<ProvisionedDatabase> {
        rec.provisioned.push(String(ref));
        await gate;
        return { name: `kestrel_project_${String(ref)}`, created: true };
      },
      destroy(ref: unknown): Promise<void> {
        rec.destroyed.push(String(ref));
        return Promise.resolve();
      },
    };
    const pool = new TierSWarmDatabasePool({
      provisioner,
      reserveRef: refFactory(),
      capacity: 1,
    });
    const warming = pool.warm();
    const rejected = assert.rejects(warming, (e: unknown) => e instanceof InputError);
    const closing = pool.close();
    release?.();
    await closing;
    await rejected;
    assert.equal(pool.ready(), 0);
    assert.deepEqual(rec.destroyed, rec.provisioned);
  });

  await it("p1_e02_t02__a_failed_reservation_is_not_leaked", async () => {
    const rec: Recorder = { provisioned: [], destroyed: [] };
    const pool = makePool(rec, 1, `r${"1".padStart(19, "0")}`);
    await assert.rejects(pool.warm(), /provision failed/);
    assert.equal(pool.ready(), 0);
    await pool.close();
    assert.deepEqual(rec.destroyed, []);
  });
});
