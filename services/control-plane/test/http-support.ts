import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.ts";
import { InMemoryIdempotencyStore } from "../src/idempotency.ts";
import type { IdempotencyStore } from "../src/idempotency.ts";
import { InMemoryControlStore } from "../src/store.ts";
import type { ControlStore } from "../src/store.ts";

export interface Harness {
  readonly app: FastifyInstance;
  readonly store: ControlStore;
  readonly idempotency: IdempotencyStore;
  readonly clock: { value: number };
}

/** Deterministic app harness: fixed id/ref factories and a mutable clock. */
export function makeApp(start = 1_700_000_000_000): Harness {
  let n = 0;
  let r = 0;
  const store = new InMemoryControlStore({
    newId: () => `id_${(n += 1)}`,
    newRef: () => `ref${String((r += 1)).padStart(17, "0")}`,
  });
  const idempotency = new InMemoryIdempotencyStore();
  const clock = { value: start };
  const app = buildApp({ store, idempotency, now: () => clock.value });
  return { app, store, idempotency, clock };
}

export const IDEM = "idempotency-key";

interface OrgBody {
  name: string;
  plan?: string;
}

export async function postOrg(app: FastifyInstance, body: OrgBody, key: string) {
  return app.inject({
    method: "POST",
    url: "/v1/orgs",
    headers: { [IDEM]: key },
    payload: body,
  });
}

export async function makeOrg(app: FastifyInstance, name = "acme", key = "org-1"): Promise<string> {
  const res = await postOrg(app, { name }, key);
  if (res.statusCode !== 201) {
    throw new Error(`org create failed: ${res.statusCode} ${res.body}`);
  }
  return res.json<{ id: string }>().id;
}

interface ProjectBody {
  org_id: string;
  name: string;
  tier: "S" | "D" | "E";
  region?: string;
  ref?: string;
}

export async function postProject(app: FastifyInstance, body: ProjectBody, key: string) {
  return app.inject({
    method: "POST",
    url: "/v1/projects",
    headers: { [IDEM]: key },
    payload: body,
  });
}

export async function makeProject(
  app: FastifyInstance,
  orgId: string,
  key = "proj-1",
): Promise<{ id: string; ref: string }> {
  const res = await postProject(app, { org_id: orgId, name: "shop", tier: "S" }, key);
  if (res.statusCode !== 201) {
    throw new Error(`project create failed: ${res.statusCode} ${res.body}`);
  }
  const body = res.json<{ id: string; ref: string }>();
  return { id: body.id, ref: body.ref };
}

interface KeyBody {
  kind: "publishable" | "secret";
  name: string;
}

export async function postKey(app: FastifyInstance, ref: string, body: KeyBody, key: string) {
  return app.inject({
    method: "POST",
    url: `/v1/projects/${ref}/keys`,
    headers: { [IDEM]: key },
    payload: body,
  });
}
