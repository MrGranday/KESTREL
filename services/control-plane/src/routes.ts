/**
 * Control-plane HTTP routes — P1-E02-T01/T03 (orgs/projects/keys/audit).
 *
 * Wires the {@link ControlStore} (in-memory stand-in or the Postgres
 * repository) + `IdempotencyStore` behind the contract-first Fastify app.
 * Every write validates with a strict JSON schema (allow-list,
 * `additionalProperties: false`, no coercion — SEC-CODE-01) and requires an
 * `Idempotency-Key` (SRS §11.4, 24 h replay). Every failure uses the SRS §11.4
 * error envelope. Reads are keyset-paginated with opaque cursors.
 *
 * Time is read once per request via the injected `now()` (routes are the
 * imperative shell; the pure core still takes injected time).
 *
 * Cursors: org/project/key pages encode the last row id; the audit page passes
 * the store's own positional cursor through unchanged (documented on the
 * store, which owns that encoding).
 */

import { createHash } from "node:crypto";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { toAudit, toCreatedKey, toKey, toList, toOrg, toProject } from "./dto.ts";
import { IDEMPOTENCY_KEY_HEADER, InputError, errorBody } from "./errors.ts";
import type { ControlErrorCode } from "./errors.ts";
import type { IdempotencyStore } from "./idempotency.ts";
import { generateApiKey, hashApiKey } from "./key-material.ts";
import { DEFAULT_PAGE_SIZE, clampPageSize, decodeCursor, encodeCursor } from "./pagination.ts";
import { type WarmDatabasePool, type WarmLease } from "./project-database-pool.ts";
import { checkRegion } from "./records.ts";
import type { ControlStore } from "./store.ts";

const REPLAY_HEADER = "idempotency-replay";
const MAX_PROJECT_NAME = 64;
const MAX_ORG_NAME = 128;
const MAX_PLAN = 32;
const MAX_ACTOR = 128;
const MAX_ID = 128;
const MAX_KEY_NAME = 64;
const MAX_GRACE_MS = 30 * 24 * 60 * 60 * 1000;

export interface RouteDeps {
  readonly store: ControlStore;
  readonly idempotency: IdempotencyStore;
  readonly now: () => number;
  /** Optional Tier S warm database reserve (FR-PL-009). */
  readonly projectDatabasePool?: WarmDatabasePool | null;
}

/**
 * Take a ready Tier S database ref when the reserve is configured and the
 * caller did not pick a ref. Validate the org/region first so an invalid
 * request cannot drain the reserve; the pool call itself provisions cold on
 * demand when the reserve is empty.
 */
async function acquireWarmLease(
  deps: RouteDeps,
  body: ProjectBody,
): Promise<WarmLease | undefined> {
  const pool = deps.projectDatabasePool;
  if (pool === null || pool === undefined) {
    return undefined;
  }
  if (body.tier !== "S" || body.ref !== undefined) {
    return undefined;
  }
  if ((await deps.store.getOrg(body.org_id)) === undefined) {
    throw new InputError();
  }
  if (body.region !== undefined) {
    checkRegion(body.region);
  }
  return pool.acquire();
}

/** Refill the reserve without delaying the committed create response. */
function topUpPool(pool: WarmDatabasePool | null | undefined): void {
  if (pool === null || pool === undefined) {
    return;
  }
  try {
    void pool.warm().catch(() => undefined);
  } catch {
    // warm() is async; a synchronous failure must not undo a committed create.
  }
}

function failError(
  reply: FastifyReply,
  requestId: string,
  status: number,
  code: ControlErrorCode,
  message: string,
  retryable = false,
): FastifyReply {
  return reply.code(status).send(errorBody({ code, message, requestId, retryable }));
}

function notFound(reply: FastifyReply, requestId: string): FastifyReply {
  return failError(reply, requestId, 404, "control.not_found", "Not found.");
}

function conflict(reply: FastifyReply, requestId: string, retryable = false): FastifyReply {
  return failError(reply, requestId, 409, "control.conflict", "Conflicting request.", retryable);
}

/** First string value of a (possibly repeated) header, else "". */
function headerValue(request: FastifyRequest, name: string): string {
  const value = request.headers[name];
  if (typeof value === "string") {
    return value;
  }
  if (Array.isArray(value)) {
    const first = value[0];
    if (typeof first === "string") {
      return first;
    }
  }
  return "";
}

/** Numeric page size from an already-validated string query param. */
function parseLimit(raw: string | undefined): number {
  return raw === undefined ? DEFAULT_PAGE_SIZE : clampPageSize(Number(raw));
}

/** Decode an opaque id cursor (`[id]`) into the raw id the store expects. */
function readIdCursor(cursor: string | undefined): string | undefined {
  if (cursor === undefined) {
    return undefined;
  }
  const values = decodeCursor(cursor);
  const first = values.length === 1 ? values[0] : undefined;
  if (typeof first !== "string" || first.length === 0 || first.length > MAX_ID) {
    throw new InputError();
  }
  return first;
}

/** Stable hash of a validated write body for idempotency conflict detection. */
function hashBody(body: unknown): string {
  return createHash("sha256").update(JSON.stringify(body), "utf8").digest("hex");
}

type IdemOutcome<T> =
  | { readonly ok: true; readonly result: T; readonly replayed: boolean }
  | { readonly ok: false; readonly retryable: boolean };

/**
 * Run one idempotent write: claim the key, run `run` on first use (releasing
 * the claim if it throws), store the response, or resolve a replay via
 * `resolveReplay`. A stored response that no longer resolves fails closed.
 * Both callbacks may hit the store, so this is async.
 */
async function idempotent<T>(
  deps: RouteDeps,
  scope: string,
  key: string,
  hash: string,
  run: () => Promise<{ response: string; result: T }>,
  resolveReplay: (response: string) => Promise<T | undefined>,
): Promise<IdemOutcome<T>> {
  const now = deps.now();
  const outcome = await deps.idempotency.begin(scope, key, hash, now);
  if (outcome.kind === "conflict") {
    return { ok: false, retryable: false };
  }
  if (outcome.kind === "in_progress") {
    return { ok: false, retryable: true };
  }
  if (outcome.kind === "replay") {
    const result = await resolveReplay(outcome.response);
    return result === undefined
      ? { ok: false, retryable: false }
      : { ok: true, result, replayed: true };
  }
  let produced: { response: string; result: T };
  try {
    produced = await run();
  } catch (error) {
    await deps.idempotency.abort(scope, key, now);
    throw error;
  }
  if (!(await deps.idempotency.complete(scope, key, produced.response, now))) {
    return { ok: false, retryable: false };
  }
  return { ok: true, result: produced.result, replayed: false };
}

const idempotencyHeaderSchema = {
  type: "object",
  required: [IDEMPOTENCY_KEY_HEADER],
  properties: {
    [IDEMPOTENCY_KEY_HEADER]: { type: "string", minLength: 1, maxLength: 128 },
  },
} as const;

const idParamsSchema = {
  type: "object",
  required: ["id"],
  additionalProperties: false,
  properties: { id: { type: "string", minLength: 1, maxLength: MAX_ID } },
} as const;

const refParamsSchema = {
  type: "object",
  required: ["ref"],
  additionalProperties: false,
  properties: { ref: { type: "string", pattern: "^[a-z0-9]{20}$" } },
} as const;

const listQuerySchema = {
  type: "object",
  additionalProperties: false,
  properties: {
    page_size: { type: "string", maxLength: 16 },
    cursor: { type: "string", maxLength: 4096 },
  },
} as const;

const projectListQuerySchema = {
  type: "object",
  required: ["org_id"],
  additionalProperties: false,
  properties: {
    org_id: { type: "string", minLength: 1, maxLength: MAX_ID },
    page_size: { type: "string", maxLength: 16 },
    cursor: { type: "string", maxLength: 4096 },
  },
} as const;

const orgCreateBodySchema = {
  type: "object",
  required: ["name"],
  additionalProperties: false,
  properties: {
    name: { type: "string", minLength: 1, maxLength: MAX_ORG_NAME },
    plan: { type: "string", minLength: 1, maxLength: MAX_PLAN },
  },
} as const;

const projectCreateBodySchema = {
  type: "object",
  required: ["org_id", "name", "tier"],
  additionalProperties: false,
  properties: {
    org_id: { type: "string", minLength: 1, maxLength: MAX_ID },
    name: { type: "string", minLength: 1, maxLength: MAX_PROJECT_NAME },
    tier: { type: "string", enum: ["S", "D", "E"] },
    region: { type: "string", minLength: 1, maxLength: 32 },
    ref: { type: "string", pattern: "^[a-z0-9]{20}$" },
  },
} as const;

const transitionBodySchema = {
  type: "object",
  required: ["to", "actor"],
  additionalProperties: false,
  properties: {
    to: {
      type: "string",
      enum: ["provisioning", "active", "suspended", "deleting", "deleted", "failed"],
    },
    actor: { type: "string", minLength: 1, maxLength: MAX_ACTOR },
  },
} as const;

const keyCreateBodySchema = {
  type: "object",
  required: ["kind", "name"],
  additionalProperties: false,
  properties: {
    kind: { type: "string", enum: ["publishable", "secret"] },
    name: { type: "string", minLength: 1, maxLength: MAX_KEY_NAME },
  },
} as const;

const rotateBodySchema = {
  type: "object",
  required: ["actor", "grace_ms"],
  additionalProperties: false,
  properties: {
    actor: { type: "string", minLength: 1, maxLength: MAX_ACTOR },
    grace_ms: { type: "integer", minimum: 1, maximum: MAX_GRACE_MS },
  },
} as const;

const revokeBodySchema = {
  type: "object",
  required: ["actor"],
  additionalProperties: false,
  properties: { actor: { type: "string", minLength: 1, maxLength: MAX_ACTOR } },
} as const;

interface OrgBody {
  name: string;
  plan?: string;
}
interface ProjectBody {
  org_id: string;
  name: string;
  tier: "S" | "D" | "E";
  region?: string;
  ref?: string;
}
interface TransitionBody {
  to: string;
  actor: string;
}
interface KeyBody {
  kind: "publishable" | "secret";
  name: string;
}
interface RotateBody {
  actor: string;
  grace_ms: number;
}
interface RevokeBody {
  actor: string;
}
interface ListQuery {
  page_size?: string;
  cursor?: string;
}
interface ProjectListQuery extends ListQuery {
  org_id: string;
}
interface RefParams {
  ref: string;
}
interface IdParams {
  id: string;
}

export function registerRoutes(app: FastifyInstance, deps: RouteDeps): void {
  // --- Organisations ------------------------------------------------------
  app.post<{ Body: OrgBody }>(
    "/v1/orgs",
    { schema: { body: orgCreateBodySchema, headers: idempotencyHeaderSchema } },
    async (request, reply) => {
      const key = headerValue(request, IDEMPOTENCY_KEY_HEADER);
      const outcome = await idempotent(
        deps,
        "orgs.create",
        key,
        hashBody(request.body),
        async () => {
          const org = await deps.store.createOrg(request.body, deps.now());
          return { response: org.id, result: toOrg(org) };
        },
        async (response) => {
          const org = await deps.store.getOrg(response);
          return org === undefined ? undefined : toOrg(org);
        },
      );
      if (!outcome.ok) {
        return conflict(reply, request.requestId, outcome.retryable);
      }
      if (outcome.replayed) {
        reply.header(REPLAY_HEADER, "true");
      }
      return reply.code(201).send(outcome.result);
    },
  );

  app.get<{ Querystring: ListQuery }>(
    "/v1/orgs",
    { schema: { querystring: listQuerySchema } },
    async (request, reply) => {
      const page = await deps.store.listOrgs(
        parseLimit(request.query.page_size),
        readIdCursor(request.query.cursor),
      );
      return reply.code(200).send(toList(page, toOrg, (id) => encodeCursor([id])));
    },
  );

  app.get<{ Params: IdParams }>(
    "/v1/orgs/:id",
    { schema: { params: idParamsSchema } },
    async (request, reply) => {
      const org = await deps.store.getOrg(request.params.id);
      return org === undefined
        ? notFound(reply, request.requestId)
        : reply.code(200).send(toOrg(org));
    },
  );

  // --- Projects -----------------------------------------------------------
  app.post<{ Body: ProjectBody }>(
    "/v1/projects",
    { schema: { body: projectCreateBodySchema, headers: idempotencyHeaderSchema } },
    async (request, reply) => {
      const body = request.body;
      const key = headerValue(request, IDEMPOTENCY_KEY_HEADER);
      const outcome = await idempotent(
        deps,
        `projects.create:${body.org_id}`,
        key,
        hashBody(body),
        async () => {
          const pool = deps.projectDatabasePool ?? null;
          const lease = await acquireWarmLease(deps, body);
          let project;
          try {
            project = await deps.store.createProject(
              {
                orgId: body.org_id,
                name: body.name,
                region: body.region,
                tier: body.tier,
                ref: lease?.ref ?? body.ref,
              },
              deps.now(),
            );
          } catch (error) {
            if (lease !== undefined && pool !== null && pool.discard !== undefined) {
              await pool.discard(lease.ref).catch(() => undefined);
            }
            throw error;
          }
          if (lease !== undefined) {
            topUpPool(pool);
          }
          return { response: project.ref, result: toProject(project) };
        },
        async (response) => {
          const project = await deps.store.getProjectByRef(response);
          return project === undefined ? undefined : toProject(project);
        },
      );
      if (!outcome.ok) {
        return conflict(reply, request.requestId, outcome.retryable);
      }
      if (outcome.replayed) {
        reply.header(REPLAY_HEADER, "true");
      }
      return reply.code(201).send(outcome.result);
    },
  );

  app.get<{ Querystring: ProjectListQuery }>(
    "/v1/projects",
    { schema: { querystring: projectListQuerySchema } },
    async (request, reply) => {
      const page = await deps.store.listProjects(
        request.query.org_id,
        parseLimit(request.query.page_size),
        readIdCursor(request.query.cursor),
      );
      return reply.code(200).send(toList(page, toProject, (id) => encodeCursor([id])));
    },
  );

  app.get<{ Params: RefParams }>(
    "/v1/projects/:ref",
    { schema: { params: refParamsSchema } },
    async (request, reply) => {
      const project = await deps.store.getProjectByRef(request.params.ref);
      return project === undefined
        ? notFound(reply, request.requestId)
        : reply.code(200).send(toProject(project));
    },
  );

  app.post<{ Params: RefParams; Body: TransitionBody }>(
    "/v1/projects/:ref/transition",
    { schema: { params: refParamsSchema, body: transitionBodySchema } },
    async (request, reply) => {
      const current = await deps.store.getProjectByRef(request.params.ref);
      if (current === undefined) {
        return notFound(reply, request.requestId);
      }
      let result;
      try {
        result = await deps.store.transition(
          request.params.ref,
          request.body.to,
          request.body.actor,
          deps.now(),
        );
      } catch (error) {
        if (error instanceof InputError) {
          return conflict(reply, request.requestId);
        }
        throw error;
      }
      return reply.code(200).send({
        project: toProject(result.record),
        changed: result.event !== null,
      });
    },
  );

  // --- Project API keys ---------------------------------------------------
  // Creating a key issues fresh opaque material (FR-API-013): the raw token is
  // returned once in `key` and only its SHA-256 hash is persisted. An
  // idempotent replay returns the same metadata with `key: null` (material is
  // never stored, so it cannot be shown twice) and the `idempotency-replay`
  // header.
  app.post<{ Params: RefParams; Body: KeyBody }>(
    "/v1/projects/:ref/keys",
    {
      schema: {
        params: refParamsSchema,
        body: keyCreateBodySchema,
        headers: idempotencyHeaderSchema,
      },
    },
    async (request, reply) => {
      const project = await deps.store.getProjectByRef(request.params.ref);
      if (project === undefined) {
        return notFound(reply, request.requestId);
      }
      const key = headerValue(request, IDEMPOTENCY_KEY_HEADER);
      const outcome = await idempotent(
        deps,
        `keys.create:${project.id}`,
        key,
        hashBody(request.body),
        async () => {
          const material = generateApiKey(request.body.kind);
          const record = await deps.store.createKey(
            {
              projectId: project.id,
              kind: request.body.kind,
              name: request.body.name,
              keyHash: hashApiKey(material),
            },
            deps.now(),
          );
          return { response: record.id, result: toCreatedKey(record, material) };
        },
        async (response) => {
          const record = await deps.store.getKey(response);
          return record === undefined ? undefined : toCreatedKey(record, null);
        },
      );
      if (!outcome.ok) {
        return conflict(reply, request.requestId, outcome.retryable);
      }
      if (outcome.replayed) {
        reply.header(REPLAY_HEADER, "true");
      }
      return reply.code(201).send(outcome.result);
    },
  );

  app.get<{ Params: RefParams; Querystring: ListQuery }>(
    "/v1/projects/:ref/keys",
    { schema: { params: refParamsSchema, querystring: listQuerySchema } },
    async (request, reply) => {
      const project = await deps.store.getProjectByRef(request.params.ref);
      if (project === undefined) {
        return notFound(reply, request.requestId);
      }
      const page = await deps.store.listKeys(
        project.id,
        parseLimit(request.query.page_size),
        readIdCursor(request.query.cursor),
      );
      return reply.code(200).send(toList(page, toKey, (id) => encodeCursor([id])));
    },
  );

  app.get<{ Params: IdParams }>(
    "/v1/keys/:id",
    { schema: { params: idParamsSchema } },
    async (request, reply) => {
      const record = await deps.store.getKey(request.params.id);
      return record === undefined
        ? notFound(reply, request.requestId)
        : reply.code(200).send(toKey(record));
    },
  );

  app.post<{ Params: IdParams; Body: RotateBody }>(
    "/v1/keys/:id/rotate",
    { schema: { params: idParamsSchema, body: rotateBodySchema } },
    async (request, reply) => {
      const record = await deps.store.getKey(request.params.id);
      if (record === undefined) {
        return notFound(reply, request.requestId);
      }
      let rotated;
      try {
        rotated = await deps.store.rotateKey(
          request.params.id,
          request.body.actor,
          deps.now(),
          request.body.grace_ms,
        );
      } catch (error) {
        if (error instanceof InputError) {
          return conflict(reply, request.requestId);
        }
        throw error;
      }
      return reply.code(200).send(toKey(rotated));
    },
  );

  app.post<{ Params: IdParams; Body: RevokeBody }>(
    "/v1/keys/:id/revoke",
    { schema: { params: idParamsSchema, body: revokeBodySchema } },
    async (request, reply) => {
      const record = await deps.store.getKey(request.params.id);
      if (record === undefined) {
        return notFound(reply, request.requestId);
      }
      const revoked = await deps.store.revokeKey(request.params.id, request.body.actor, deps.now());
      return reply.code(200).send(toKey(revoked));
    },
  );

  // --- Audit --------------------------------------------------------------
  app.get<{ Querystring: ListQuery }>(
    "/v1/audit",
    { schema: { querystring: listQuerySchema } },
    async (request, reply) => {
      // The audit store owns its positional cursor: pass it through unchanged.
      const page = await deps.store.listAuditPage(
        parseLimit(request.query.page_size),
        request.query.cursor,
      );
      return reply.code(200).send({
        items: page.items.map(toAudit),
        next_cursor: page.nextCursor,
      });
    },
  );
}
