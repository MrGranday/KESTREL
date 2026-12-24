/**
 * Tier S warm-pool wiring in the HTTP project create flow (P1-E02-T02,
 * FR-PL-009, SRS §10.2) - no database.
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { buildApp } from "../src/app.ts";
import { InputError } from "../src/errors.ts";
import { InMemoryIdempotencyStore } from "../src/idempotency.ts";
import type { WarmDatabasePool, WarmLease } from "../src/project-database-pool.ts";
import { InMemoryControlStore } from "../src/store.ts";
import type { ControlStore, StoredProject } from "../src/store.ts";
import { makeOrg, postProject } from "./http-support.ts";

interface ProjectJson {
  ref: string;
  tier: string;
}

interface PoolState {
  acquireCalls: number;
  warmCalls: number;
  discarded: string[];
}

function refFor(n: number): string {
  return `warm${String(n).padStart(16, "0")}`;
}

function makeFakePool(
  refs: readonly string[],
  warmLease = true,
): { pool: WarmDatabasePool; state: PoolState } {
  const queue = [...refs];
  const state: PoolState = { acquireCalls: 0, warmCalls: 0, discarded: [] };
  const pool: WarmDatabasePool = {
    capacity: refs.length,
    ready: () => queue.length,
    warm(): Promise<void> {
      state.warmCalls += 1;
      return Promise.resolve();
    },
    acquire(): Promise<WarmLease> {
      state.acquireCalls += 1;
      const ref = queue.shift();
      if (ref === undefined) {
        return Promise.reject(new InputError());
      }
      return Promise.resolve({ ref, warm: warmLease });
    },
    discard(ref: unknown): Promise<void> {
      state.discarded.push(String(ref));
      return Promise.resolve();
    },
    close(): Promise<void> {
      return Promise.resolve();
    },
  };
  return { pool, state };
}

function makePoolApp(pool: WarmDatabasePool, store?: ControlStore) {
  let n = 0;
  let r = 0;
  const baseStore =
    store ??
    new InMemoryControlStore({
      newId: () => `id_${(n += 1)}`,
      newRef: () => `ref${String((r += 1)).padStart(17, "0")}`,
    });
  const idempotency = new InMemoryIdempotencyStore();
  const clock = { value: 1_700_000_000_000 };
  const app = buildApp({
    store: baseStore,
    idempotency,
    now: () => clock.value,
    projectDatabasePool: pool,
  });
  return { app, store: baseStore };
}

class FlakyStore extends InMemoryControlStore {
  private failNext = true;

  override async createProject(input: unknown, now: unknown): Promise<StoredProject> {
    if (this.failNext) {
      this.failNext = false;
      throw new InputError();
    }
    return super.createProject(input, now);
  }
}

await describe("HTTP project create with the Tier S warm pool (FR-PL-009)", async () => {
  await it("fr_pl_009__tier_s_create_uses_the_warm_pool_ref_and_tops_up", async () => {
    const ref = refFor(1);
    const { pool, state } = makeFakePool([ref]);
    const { app } = makePoolApp(pool);
    const orgId = await makeOrg(app);

    const res = await postProject(app, { org_id: orgId, name: "shop", tier: "S" }, "p1");
    assert.equal(res.statusCode, 201);
    assert.equal(res.json<ProjectJson>().ref, ref);
    assert.equal(state.acquireCalls, 1);
    assert.equal(state.warmCalls, 1);
    assert.deepEqual(state.discarded, []);

    const fetched = await app.inject({ method: "GET", url: `/v1/projects/${ref}` });
    assert.equal(fetched.statusCode, 200);
    assert.equal(fetched.json<ProjectJson>().ref, ref);
  });

  await it("fr_pl_003__idempotent_replay_does_not_acquire_a_second_database", async () => {
    const ref = refFor(1);
    const { pool, state } = makeFakePool([ref, refFor(2)]);
    const { app } = makePoolApp(pool);
    const orgId = await makeOrg(app);
    const body = { org_id: orgId, name: "shop", tier: "S" as const };

    const first = await postProject(app, body, "p1");
    const second = await postProject(app, body, "p1");
    assert.equal(first.statusCode, 201);
    assert.equal(second.statusCode, 201);
    assert.equal(second.headers["idempotency-replay"], "true");
    assert.equal(second.json<ProjectJson>().ref, ref);
    assert.equal(state.acquireCalls, 1);
    assert.equal(state.warmCalls, 1);
  });

  await it("fr_pl_009__non_tier_s_and_explicit_ref_requests_bypass_the_pool", async () => {
    const { pool, state } = makeFakePool([refFor(1), refFor(2)]);
    const { app } = makePoolApp(pool);
    const orgId = await makeOrg(app);

    const tierD = await postProject(app, { org_id: orgId, name: "d", tier: "D" }, "p-d");
    assert.equal(tierD.statusCode, 201);
    const tierE = await postProject(app, { org_id: orgId, name: "e", tier: "E" }, "p-e");
    assert.equal(tierE.statusCode, 201);

    const explicit = refFor(99);
    const supplied = await postProject(
      app,
      { org_id: orgId, name: "s", tier: "S", ref: explicit },
      "p-s",
    );
    assert.equal(supplied.statusCode, 201);
    assert.equal(supplied.json<ProjectJson>().ref, explicit);
    assert.equal(state.acquireCalls, 0);
    assert.equal(state.warmCalls, 0);
  });

  await it("fr_pl_009__failed_create_discards_the_lease_and_aborts_idempotency", async () => {
    const firstRef = refFor(1);
    const secondRef = refFor(2);
    const { pool, state } = makeFakePool([firstRef, secondRef]);
    const { app } = makePoolApp(pool, new FlakyStore());
    const orgId = await makeOrg(app);
    const body = { org_id: orgId, name: "shop", tier: "S" as const };

    const failed = await postProject(app, body, "p1");
    assert.equal(failed.statusCode, 400);
    assert.deepEqual(state.discarded, [firstRef]);
    assert.equal(state.acquireCalls, 1);
    assert.equal(state.warmCalls, 0);

    const retried = await postProject(app, body, "p1");
    assert.equal(retried.statusCode, 201);
    assert.equal(retried.json<ProjectJson>().ref, secondRef);
    assert.equal(state.acquireCalls, 2);
    assert.equal(state.warmCalls, 1);
  });

  await it("fr_pl_009__invalid_org_does_not_drain_the_reserve", async () => {
    const { pool, state } = makeFakePool([refFor(1)]);
    const { app } = makePoolApp(pool);

    const res = await postProject(app, { org_id: "missing", name: "shop", tier: "S" }, "p1");
    assert.equal(res.statusCode, 400);
    assert.equal(state.acquireCalls, 0);
    assert.deepEqual(state.discarded, []);
  });

  await it("fr_pl_009__cold_lease_still_creates_the_project_with_the_leased_ref", async () => {
    const ref = refFor(1);
    const { pool, state } = makeFakePool([ref], false);
    const { app } = makePoolApp(pool);
    const orgId = await makeOrg(app);

    const res = await postProject(app, { org_id: orgId, name: "shop", tier: "S" }, "p1");
    assert.equal(res.statusCode, 201);
    assert.equal(res.json<ProjectJson>().ref, ref);
    assert.equal(state.acquireCalls, 1);
  });
});
