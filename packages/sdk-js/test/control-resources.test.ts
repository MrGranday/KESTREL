import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import {
  CONTROL_REQUEST_ID_HEADER,
  IDEMPOTENCY_KEY_HEADER,
  createControlClient,
} from "../src/control/client.ts";

const REF = "abcdefghij0123456789";
const ORG = { id: "org_1", name: "Acme", plan: "free", created_at: 1 };
const PROJECT = {
  id: "p1",
  org_id: "org_1",
  ref: REF,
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
const AUDIT = { actor: "a", action: "org.create", target: "org_1", at: 5 };

interface Seen {
  method: string;
  url: string;
  requestId: string | undefined;
  idempotencyKey: string | undefined;
  body: unknown;
}

let seen: Seen | undefined;
let responseStatus = 200;
let responseBody: unknown = {};

function json(res: http.ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
}

await describe("control resource methods (route mirroring)", async () => {
  let server: http.Server;
  let origin: string;
  let client: ReturnType<typeof createControlClient>;

  before(async () => {
    server = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (chunk: Buffer) => chunks.push(chunk));
      req.on("end", () => {
        const raw = Buffer.concat(chunks).toString("utf8");
        seen = {
          method: req.method ?? "",
          url: req.url ?? "",
          requestId: req.headers[CONTROL_REQUEST_ID_HEADER] as string | undefined,
          idempotencyKey: req.headers[IDEMPOTENCY_KEY_HEADER] as string | undefined,
          body: raw.length > 0 ? (JSON.parse(raw) as unknown) : undefined,
        };
        json(res, responseStatus, responseBody);
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    client = createControlClient({ baseUrl: origin });
  });

  after(() => {
    server.close();
  });

  function reset(status: number, body: unknown): void {
    responseStatus = status;
    responseBody = body;
    seen = undefined;
  }

  await it("fr_dx_002__orgs_create_posts_with_idempotency_key", async () => {
    reset(201, ORG);
    const result = await client.orgs.create({ name: "Acme", plan: "free" });
    assert.equal(result.data.id, "org_1");
    assert.equal(seen?.method, "POST");
    assert.equal(seen?.url, "/v1/orgs");
    assert.deepEqual(seen?.body, { name: "Acme", plan: "free" });
    assert.match(seen?.idempotencyKey ?? "", /^idem_/);
  });

  await it("fr_dx_002__orgs_create_honours_caller_idempotency_key", async () => {
    reset(201, ORG);
    await client.orgs.create({ name: "Acme" }, { idempotencyKey: "idem_caller" });
    assert.equal(seen?.idempotencyKey, "idem_caller");
    assert.deepEqual(seen?.body, { name: "Acme" });
  });

  await it("fr_dx_002__orgs_get_and_list_use_expected_paths", async () => {
    reset(200, ORG);
    await client.orgs.get("org_1");
    assert.equal(seen?.method, "GET");
    assert.equal(seen?.url, "/v1/orgs/org_1");

    reset(200, { items: [ORG], next_cursor: "NEXT" });
    const page = await client.orgs.list({ pageSize: 2, cursor: "CUR" });
    assert.equal(seen?.url, "/v1/orgs?page_size=2&cursor=CUR");
    assert.equal(page.data.items.length, 1);
    assert.equal(page.data.next_cursor, "NEXT");
  });

  await it("fr_dx_002__projects_create_get_list_and_transition", async () => {
    reset(201, PROJECT);
    await client.projects.create({ org_id: "org_1", name: "Proj", tier: "S" });
    assert.equal(seen?.url, "/v1/projects");
    assert.deepEqual(seen?.body, { org_id: "org_1", name: "Proj", tier: "S" });
    assert.match(seen?.idempotencyKey ?? "", /^idem_/);

    reset(200, PROJECT);
    await client.projects.get(REF);
    assert.equal(seen?.url, `/v1/projects/${REF}`);

    reset(200, { items: [PROJECT], next_cursor: null });
    await client.projects.list({ orgId: "org_1", pageSize: 5 });
    assert.equal(seen?.url, "/v1/projects?org_id=org_1&page_size=5");

    reset(200, { project: PROJECT, changed: true });
    const transition = await client.projects.transition(REF, { to: "active", actor: "a" });
    assert.equal(transition.data.changed, true);
    assert.equal(seen?.url, `/v1/projects/${REF}/transition`);
    assert.deepEqual(seen?.body, { to: "active", actor: "a" });
    assert.equal(seen?.idempotencyKey, undefined);
  });

  await it("fr_dx_002__keys_create_list_get_rotate_revoke", async () => {
    reset(201, KEY);
    await client.keys.create(REF, { kind: "secret", name: "default" });
    assert.equal(seen?.url, `/v1/projects/${REF}/keys`);
    assert.deepEqual(seen?.body, { kind: "secret", name: "default" });
    assert.match(seen?.idempotencyKey ?? "", /^idem_/);

    reset(200, { items: [KEY], next_cursor: null });
    await client.keys.list(REF);
    assert.equal(seen?.url, `/v1/projects/${REF}/keys`);

    reset(200, KEY);
    await client.keys.get("k1");
    assert.equal(seen?.url, "/v1/keys/k1");

    reset(200, { ...KEY, status: "retiring", grace_until: 99 });
    const rotated = await client.keys.rotate("k1", { actor: "a", grace_ms: 3600 });
    assert.equal(rotated.data.status, "retiring");
    assert.equal(seen?.url, "/v1/keys/k1/rotate");
    assert.deepEqual(seen?.body, { actor: "a", grace_ms: 3600 });
    assert.equal(seen?.idempotencyKey, undefined);

    reset(200, { ...KEY, status: "revoked" });
    await client.keys.revoke("k1", { actor: "a" });
    assert.equal(seen?.url, "/v1/keys/k1/revoke");
    assert.deepEqual(seen?.body, { actor: "a" });
    assert.equal(seen?.idempotencyKey, undefined);
  });

  await it("fr_dx_002__audit_list_maps_optional_lifecycle_fields", async () => {
    reset(200, {
      items: [
        AUDIT,
        { ...AUDIT, actor: "b", action: "project.transition", from: "provisioning", to: "active" },
      ],
      next_cursor: null,
    });
    const page = await client.audit.list();
    assert.equal(seen?.url, "/v1/audit");
    assert.equal(page.data.items.length, 2);
    assert.equal(page.data.items[0]?.from, undefined);
    assert.equal(page.data.items[1]?.from, "provisioning");
  });

  await it("fr_dx_002__invalid_inputs_fail_closed_before_the_request", () => {
    assert.throws(() => client.projects.get("SHORT"), /client\.invalid_config/);
    assert.throws(
      () => client.projects.create({ org_id: "org_1", name: "P", tier: "X" as never }),
      /client\.invalid_config/,
    );
    assert.throws(() => client.orgs.list({ pageSize: 0 }), /client\.invalid_config/);
    assert.throws(() => client.orgs.list({ pageSize: 1001 }), /client\.invalid_config/);
    assert.throws(
      () => client.keys.rotate("k1", { actor: "a", grace_ms: 0 }),
      /client\.invalid_config/,
    );
    assert.throws(
      () => client.projects.transition(REF, { to: "nope" as never, actor: "a" }),
      /client\.invalid_config/,
    );
  });
});
