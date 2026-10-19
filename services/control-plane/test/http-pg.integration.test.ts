/**
 * Control-plane HTTP over PgControlStore (needs a real Postgres).
 *
 * Wires the Fastify app to the Postgres repository and durable idempotency
 * store and exercises the routes end-to-end, proving the async store contract
 * is honoured through the HTTP layer (idempotent writes, transitions, keys,
 * audit). Skipped without DATABASE_URL (local dev and the Windows CI job).
 */

import { after, before, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import type { FastifyInstance } from "fastify";
import { Pool } from "pg";
import { buildApp } from "../src/app.ts";
import { runMigrations } from "../src/migrations.ts";
import { PgIdempotencyStore } from "../src/pg-idempotency.ts";
import { PgControlStore } from "../src/pg-store.ts";

const dsn = process.env["DATABASE_URL"];
const integration = dsn === undefined || dsn.length === 0 ? describe.skip : describe;
const connectionString = dsn ?? "";

const IDEM = "idempotency-key";
const NOW = 1_700_000_000_000;

await integration("control-plane HTTP over Postgres (integration)", async () => {
  const pool = new Pool({ connectionString });
  let app: FastifyInstance;

  before(async () => {
    await runMigrations(pool);
    let n = 0;
    let r = 0;
    const store = new PgControlStore({
      pool,
      newId: () => `00000000-0000-4000-8000-${String((n += 1)).padStart(12, "0")}`,
      newRef: () => `hx${String((r += 1)).padStart(18, "0")}`,
    });
    app = buildApp({ store, idempotency: new PgIdempotencyStore({ pool }), now: () => NOW });
    await app.ready();
  });

  beforeEach(async () => {
    await pool.query(
      "TRUNCATE idempotency_keys, operations, audit_events, project_api_keys, projects, organizations RESTART IDENTITY CASCADE",
    );
  });

  after(async () => {
    await app.close();
    await pool.end();
  });

  await it("post_org_is_created_then_replayed_without_duplication", async () => {
    const first = await app.inject({
      method: "POST",
      url: "/v1/orgs",
      headers: { [IDEM]: "org-key-1" },
      payload: { name: "acme" },
    });
    assert.equal(first.statusCode, 201);
    const org = first.json<{ id: string }>();
    assert.match(org.id, /^[0-9a-f-]{36}$/);

    const replay = await app.inject({
      method: "POST",
      url: "/v1/orgs",
      headers: { [IDEM]: "org-key-1" },
      payload: { name: "acme" },
    });
    assert.equal(replay.statusCode, 201);
    assert.equal(replay.headers["idempotency-replay"], "true");
    assert.equal(replay.json<{ id: string }>().id, org.id);

    const list = await app.inject({ method: "GET", url: "/v1/orgs" });
    assert.equal(list.statusCode, 200);
    assert.equal(list.json<{ items: unknown[] }>().items.length, 1);
  });

  await it("project_create_transition_and_key_round_trip", async () => {
    const orgRes = await app.inject({
      method: "POST",
      url: "/v1/orgs",
      headers: { [IDEM]: "org-key-2" },
      payload: { name: "beta" },
    });
    const org = orgRes.json<{ id: string }>();

    const projectRes = await app.inject({
      method: "POST",
      url: "/v1/projects",
      headers: { [IDEM]: "proj-key-1" },
      payload: { org_id: org.id, name: "shop", tier: "S", region: "eu-central-1" },
    });
    assert.equal(projectRes.statusCode, 201);
    const project = projectRes.json<{ ref: string; generation: number }>();
    assert.match(project.ref, /^[a-z0-9]{20}$/);
    assert.equal(project.generation, 1);

    const active = await app.inject({
      method: "POST",
      url: `/v1/projects/${project.ref}/transition`,
      payload: { to: "active", actor: "op_1" },
    });
    assert.equal(active.statusCode, 200);
    const body = active.json<{
      project: { lifecycle: string; generation: number };
      changed: boolean;
    }>();
    assert.equal(body.project.lifecycle, "active");
    assert.equal(body.project.generation, 2);
    assert.equal(body.changed, true);

    const keyRes = await app.inject({
      method: "POST",
      url: `/v1/projects/${project.ref}/keys`,
      headers: { [IDEM]: "key-key-1" },
      payload: { kind: "secret", name: "server" },
    });
    assert.equal(keyRes.statusCode, 201);
    const key = keyRes.json<{ id: string; status: string; key: string | null }>();
    assert.equal(key.status, "active");
    assert.match(key.key ?? "", /^sb_secret_[0-9A-Za-z]{32}$/);

    const keys = await app.inject({ method: "GET", url: `/v1/projects/${project.ref}/keys` });
    assert.equal(keys.statusCode, 200);
    assert.equal(keys.json<{ items: unknown[] }>().items.length, 1);

    const audit = await app.inject({ method: "GET", url: "/v1/audit" });
    assert.equal(audit.statusCode, 200);
    const actions = audit.json<{ items: { action: string }[] }>().items.map((i) => i.action);
    assert.deepEqual(actions, ["org.created", "project.created", "project.active", "key.created"]);

    const missing = await app.inject({ method: "GET", url: `/v1/projects/${"0".repeat(20)}` });
    assert.equal(missing.statusCode, 404);
  });

  await it("srs_11_4__replay_survives_a_new_app_and_store_instance", async () => {
    // First app claims and completes the key.
    const first = await app.inject({
      method: "POST",
      url: "/v1/orgs",
      headers: { [IDEM]: "dur-1" },
      payload: { name: "durable" },
    });
    assert.equal(first.statusCode, 201);
    const orgId = first.json<{ id: string }>().id;

    // A brand-new app over brand-new store objects (same database) must replay
    // from the durable idempotency row, not from any in-process state.
    let n = 100;
    const replayStore = new PgControlStore({
      pool,
      newId: () => `00000000-0000-4000-8000-${String((n += 1)).padStart(12, "0")}`,
    });
    const replayApp = buildApp({
      store: replayStore,
      idempotency: new PgIdempotencyStore({ pool }),
      now: () => NOW,
    });
    await replayApp.ready();
    try {
      const replay = await replayApp.inject({
        method: "POST",
        url: "/v1/orgs",
        headers: { [IDEM]: "dur-1" },
        payload: { name: "durable" },
      });
      assert.equal(replay.statusCode, 201);
      assert.equal(replay.headers["idempotency-replay"], "true");
      assert.equal(replay.json<{ id: string }>().id, orgId);

      const count = await pool.query<{ n: string }>("SELECT count(*) AS n FROM organizations");
      assert.equal(count.rows[0]?.n, "1");
    } finally {
      await replayApp.close();
    }
  });
});
