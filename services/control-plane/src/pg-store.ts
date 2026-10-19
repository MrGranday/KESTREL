/**
 * Postgres-backed control store — P1-E02-T01 persistence (SRS §11.1/§11.2).
 *
 * Implements the async {@link ControlStore} contract over the schema in
 * `db/control-plane/migrations` (see `migrations.ts`). It reuses the SAME
 * validation/record primitives as {@link InMemoryControlStore} (`records.ts`)
 * and the same pure lifecycle machines, so the two implementations cannot
 * drift; the DB CHECK/FK/UNIQUE constraints are defence in depth behind the
 * application checks.
 *
 * Semantics mirror the in-memory stand-in with two deliberate differences,
 * both documented:
 * - capacities: the in-memory dev bounds (`MAX_ORGS`, …) are NOT enforced here
 *   (the database is the bound); validation of everything else is identical.
 * - audit log: append-only and unbounded here, versus the in-memory bounded
 *   drop-oldest ring.
 *
 * No raw key material is ever stored: only the SHA-256 hex of an issued token
 * in `project_api_key_material` (FR-API-013). Timestamps are epoch
 * milliseconds in the record objects and `timestamptz` in the database.
 */

import type { Pool, PoolClient } from "pg";
import {
  beginRotation,
  createRecord as createKeyRecord,
  isUsable as isKeyRecordUsable,
  revoke as revokeKeyRecord,
  type KeyRecord,
  type KeyStatus,
} from "./key-lifecycle.ts";
import { clampPageSize, decodeCursor, encodeCursor } from "./pagination.ts";
import {
  createProject,
  transitionProject,
  type ProjectStatus,
  type TransitionResult,
} from "./project-lifecycle.ts";
import {
  DEFAULT_REGION,
  MAX_ORG_NAME,
  REF_ATTEMPTS,
  checkId,
  checkKeyHash,
  checkPlan,
  checkRef,
  checkRegion,
  checkText,
  checkTier,
  checkTime,
  defaultNewId,
  defaultNewRef,
  fail,
  isRecord,
  type AuditRecord,
  type OrgRecord,
  type Page,
  type StoredProject,
} from "./records.ts";
import type { ControlStore } from "./store.ts";

const PG_UNIQUE_VIOLATION = "23505";
const PG_FOREIGN_KEY_VIOLATION = "23503";
const PG_CHECK_VIOLATION = "23514";
const PG_INVALID_TEXT_REPRESENTATION = "22P02";

/** A canonical 8-4-4-4-12 hex UUID (the shape of every `uuid` column here). */
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface PgControlStoreOptions {
  /** Connection pool over the control database (migrations already applied). */
  readonly pool: Pool;
  /** Id factory (default: `crypto.randomUUID()`, matching `gen_random_uuid()`). */
  readonly newId?: () => string;
  /** Ref factory (default: 20 CSPRNG chars from `[a-z0-9]`). */
  readonly newRef?: () => string;
}

interface OrgRow {
  id: string;
  name: string;
  plan: string;
  created_at: Date;
}
interface ProjectRow {
  id: string;
  org_id: string;
  ref: string;
  name: string;
  region: string;
  tier: string;
  lifecycle: string;
  generation: string | number;
  created_at: Date;
  updated_at: Date;
}
interface KeyRow {
  id: string;
  project_id: string;
  kind: string;
  name: string;
  status: string;
  created_at: Date;
  grace_until: Date | null;
  last_used_at: Date | null;
}
interface AuditRow {
  id: string;
  actor: string;
  action: string;
  target: string;
  at: Date;
  from_status: string | null;
  to_status: string | null;
}

function isPgError(error: unknown, code: string): boolean {
  return typeof error === "object" && error !== null && (error as { code?: unknown }).code === code;
}

/** Any DB constraint violation we surface as validation is a client error. */
function toInputError(error: unknown): never {
  if (
    isPgError(error, PG_UNIQUE_VIOLATION) ||
    isPgError(error, PG_FOREIGN_KEY_VIOLATION) ||
    isPgError(error, PG_CHECK_VIOLATION) ||
    isPgError(error, PG_INVALID_TEXT_REPRESENTATION)
  ) {
    throw fail();
  }
  throw error;
}

/**
 * Validate an id destined for a `uuid` column. `checkId` only bounds the text
 * (it is also used for free-form actors), so without this a malformed id would
 * reach Postgres and surface a driver error; in-memory lookups treat such ids
 * as simply absent. Rejecting here keeps both stores' semantics identical.
 */
function checkUuid(value: unknown): string {
  const id = checkId(value);
  if (!UUID_PATTERN.test(id)) {
    throw fail();
  }
  return id;
}

function toOrg(row: OrgRow): OrgRecord {
  return { id: row.id, name: row.name, plan: row.plan, createdAt: row.created_at.getTime() };
}

function toProject(row: ProjectRow): StoredProject {
  return {
    id: row.id,
    orgId: row.org_id,
    ref: checkRef(row.ref),
    name: row.name,
    region: row.region,
    tier: checkTier(row.tier),
    status: row.lifecycle as ProjectStatus,
    generation: Number(row.generation),
    createdAt: row.created_at.getTime(),
    updatedAt: row.updated_at.getTime(),
  };
}

function toKey(row: KeyRow): KeyRecord {
  return {
    id: row.id,
    projectId: row.project_id,
    kind: row.kind as KeyRecord["kind"],
    name: row.name,
    status: row.status as KeyStatus,
    createdAt: row.created_at.getTime(),
    graceUntil: row.grace_until === null ? null : row.grace_until.getTime(),
    lastUsedAt: row.last_used_at === null ? null : row.last_used_at.getTime(),
  };
}

function toAudit(row: AuditRow): AuditRecord {
  const entry: {
    actor: string;
    action: string;
    target: string;
    at: number;
    from?: ProjectStatus;
    to?: ProjectStatus;
  } = {
    actor: row.actor,
    action: row.action,
    target: row.target,
    at: row.at.getTime(),
  };
  if (row.from_status !== null) {
    entry.from = row.from_status as ProjectStatus;
  }
  if (row.to_status !== null) {
    entry.to = row.to_status as ProjectStatus;
  }
  return entry;
}

export class PgControlStore implements ControlStore {
  private readonly pool: Pool;
  private readonly newId: () => string;
  private readonly newRef: () => string;

  constructor(options: PgControlStoreOptions) {
    if (typeof options !== "object" || options === null || options.pool === undefined) {
      throw fail();
    }
    this.pool = options.pool;
    this.newId = options.newId ?? defaultNewId;
    this.newRef = options.newRef ?? defaultNewRef;
  }

  private async tx<T>(run: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const result = await run(client);
      await client.query("COMMIT");
      return result;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  private async insertAudit(client: PoolClient, entry: AuditRecord): Promise<void> {
    await client.query(
      `INSERT INTO audit_events (actor, action, target, at, from_status, to_status)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [
        entry.actor,
        entry.action,
        entry.target,
        new Date(entry.at),
        entry.from ?? null,
        entry.to ?? null,
      ],
    );
  }

  async createOrg(input: unknown, now: unknown): Promise<OrgRecord> {
    if (!isRecord(input)) {
      throw fail();
    }
    const name = checkText(input.name, MAX_ORG_NAME);
    const plan = checkPlan(input.plan);
    const at = checkTime(now);
    const id = checkUuid(this.newId());
    return this.tx(async (client) => {
      let row: OrgRow | undefined;
      try {
        const res = await client.query<OrgRow>(
          `INSERT INTO organizations (id, name, plan, created_at)
           VALUES ($1, $2, $3, $4) RETURNING *`,
          [id, name, plan, new Date(at)],
        );
        row = res.rows[0];
      } catch (error) {
        toInputError(error);
      }
      if (row === undefined) {
        throw fail();
      }
      await this.insertAudit(client, { actor: "system", action: "org.created", target: id, at });
      return toOrg(row);
    });
  }

  async getOrg(id: unknown): Promise<OrgRecord | undefined> {
    const key = checkId(id);
    if (!UUID_PATTERN.test(key)) {
      return undefined;
    }
    const res = await this.pool.query<OrgRow>(`SELECT * FROM organizations WHERE id = $1`, [key]);
    const row = res.rows[0];
    return row === undefined ? undefined : toOrg(row);
  }

  async listOrgs(limit: unknown, cursor?: unknown): Promise<Page<OrgRecord>> {
    const size = clampPageSize(limit);
    let rows: OrgRow[];
    if (cursor === undefined) {
      const res = await this.pool.query<OrgRow>(
        `SELECT * FROM organizations ORDER BY created_at, id LIMIT $1`,
        [size + 1],
      );
      rows = res.rows;
    } else {
      const after = checkUuid(cursor);
      const seek = await this.pool.query<{ created_at: Date; id: string }>(
        `SELECT created_at, id FROM organizations WHERE id = $1`,
        [after],
      );
      const anchor = seek.rows[0];
      if (anchor === undefined) {
        throw fail();
      }
      const res = await this.pool.query<OrgRow>(
        `SELECT * FROM organizations
         WHERE (created_at, id) > ($1, $2) ORDER BY created_at, id LIMIT $3`,
        [anchor.created_at, anchor.id, size + 1],
      );
      rows = res.rows;
    }
    return pageEnd(
      rows,
      size,
      (row) => toOrg(row),
      (row) => row.id,
    );
  }

  async createProject(input: unknown, now: unknown): Promise<StoredProject> {
    if (!isRecord(input)) {
      throw fail();
    }
    const orgId = checkUuid(input.orgId);
    const region = checkRegion(input.region ?? DEFAULT_REGION);
    const tier = checkTier(input.tier);
    const at = checkTime(now);
    const suppliedRef = input.ref === undefined ? null : checkRef(input.ref);
    const id = checkUuid(this.newId());
    const base = createProject({ id, orgId, name: input.name }, at);
    return this.tx(async (client) => {
      const org = await client.query(`SELECT 1 FROM organizations WHERE id = $1`, [orgId]);
      if (org.rowCount === 0) {
        throw fail();
      }
      let row: ProjectRow | undefined;
      let lastError: unknown;
      for (let attempt = 0; attempt < REF_ATTEMPTS; attempt += 1) {
        const ref = suppliedRef ?? checkRef(this.newRef());
        try {
          const res = await client.query<ProjectRow>(
            `INSERT INTO projects (id, org_id, ref, name, region, tier, lifecycle, generation, created_at, updated_at)
             VALUES ($1, $2, $3, $4, $5, $6, 'provisioning', 1, $7, $7)
             ON CONFLICT (ref) DO NOTHING
             RETURNING *`,
            [id, orgId, ref, base.name, region, tier, new Date(at)],
          );
          row = res.rows[0];
          if (row !== undefined) {
            break;
          }
          if (suppliedRef !== null) {
            throw fail();
          }
        } catch (error) {
          if (isPgError(error, PG_UNIQUE_VIOLATION) && suppliedRef !== null) {
            throw fail();
          }
          lastError = error;
          break;
        }
      }
      if (row === undefined) {
        if (lastError !== undefined) {
          toInputError(lastError);
        }
        throw fail();
      }
      await this.insertAudit(client, {
        actor: "system",
        action: "project.created",
        target: id,
        at,
      });
      return toProject(row);
    });
  }

  async getProjectByRef(ref: unknown): Promise<StoredProject | undefined> {
    const res = await this.pool.query<ProjectRow>(`SELECT * FROM projects WHERE ref = $1`, [
      checkRef(ref),
    ]);
    const row = res.rows[0];
    return row === undefined ? undefined : toProject(row);
  }

  async listProjects(
    orgId: unknown,
    limit: unknown,
    cursor?: unknown,
  ): Promise<Page<StoredProject>> {
    const org = checkUuid(orgId);
    const exists = await this.pool.query(`SELECT 1 FROM organizations WHERE id = $1`, [org]);
    if (exists.rowCount === 0) {
      throw fail();
    }
    const size = clampPageSize(limit);
    let rows: ProjectRow[];
    if (cursor === undefined) {
      const res = await this.pool.query<ProjectRow>(
        `SELECT * FROM projects WHERE org_id = $1 ORDER BY created_at, id LIMIT $2`,
        [org, size + 1],
      );
      rows = res.rows;
    } else {
      const after = checkUuid(cursor);
      const seek = await this.pool.query<{ created_at: Date; id: string }>(
        `SELECT created_at, id FROM projects WHERE id = $1 AND org_id = $2`,
        [after, org],
      );
      const anchor = seek.rows[0];
      if (anchor === undefined) {
        throw fail();
      }
      const res = await this.pool.query<ProjectRow>(
        `SELECT * FROM projects
         WHERE org_id = $1 AND (created_at, id) > ($2, $3)
         ORDER BY created_at, id LIMIT $4`,
        [org, anchor.created_at, anchor.id, size + 1],
      );
      rows = res.rows;
    }
    return pageEnd(rows, size, toProject, (row) => row.id);
  }

  async createKey(input: unknown, now: unknown): Promise<KeyRecord> {
    if (!isRecord(input)) {
      throw fail();
    }
    const projectId = checkUuid(input.projectId);
    const at = checkTime(now);
    const keyHash = input.keyHash === undefined ? null : checkKeyHash(input.keyHash);
    const id = checkUuid(this.newId());
    const key = createKeyRecord({ id, projectId, kind: input.kind, name: input.name }, at);
    return this.tx(async (client) => {
      const project = await client.query(`SELECT 1 FROM projects WHERE id = $1`, [projectId]);
      if (project.rowCount === 0) {
        throw fail();
      }
      let row: KeyRow | undefined;
      try {
        const res = await client.query<KeyRow>(
          `INSERT INTO project_api_keys (id, project_id, kind, name, status, created_at, grace_until, last_used_at)
           VALUES ($1, $2, $3, $4, 'active', $5, NULL, NULL) RETURNING *`,
          [key.id, projectId, key.kind, key.name, new Date(at)],
        );
        row = res.rows[0];
        if (keyHash !== null) {
          await client.query(
            `INSERT INTO project_api_key_material (key_hash, key_id) VALUES ($1, $2)`,
            [keyHash, key.id],
          );
        }
      } catch (error) {
        toInputError(error);
      }
      if (row === undefined) {
        throw fail();
      }
      await this.insertAudit(client, {
        actor: "system",
        action: "key.created",
        target: key.id,
        at,
      });
      return toKey(row);
    });
  }

  async getKey(id: unknown): Promise<KeyRecord | undefined> {
    const key = checkId(id);
    if (!UUID_PATTERN.test(key)) {
      return undefined;
    }
    const res = await this.pool.query<KeyRow>(`SELECT * FROM project_api_keys WHERE id = $1`, [
      key,
    ]);
    const row = res.rows[0];
    return row === undefined ? undefined : toKey(row);
  }

  async getKeyByHash(hash: unknown): Promise<KeyRecord | undefined> {
    const digest = checkKeyHash(hash);
    const res = await this.pool.query<KeyRow>(
      `SELECT k.* FROM project_api_keys k
       JOIN project_api_key_material m ON m.key_id = k.id
       WHERE m.key_hash = $1`,
      [digest],
    );
    const row = res.rows[0];
    return row === undefined ? undefined : toKey(row);
  }

  async listKeys(projectId: unknown, limit: unknown, cursor?: unknown): Promise<Page<KeyRecord>> {
    const project = checkUuid(projectId);
    const exists = await this.pool.query(`SELECT 1 FROM projects WHERE id = $1`, [project]);
    if (exists.rowCount === 0) {
      throw fail();
    }
    const size = clampPageSize(limit);
    let rows: KeyRow[];
    if (cursor === undefined) {
      const res = await this.pool.query<KeyRow>(
        `SELECT * FROM project_api_keys WHERE project_id = $1 ORDER BY created_at, id LIMIT $2`,
        [project, size + 1],
      );
      rows = res.rows;
    } else {
      const after = checkUuid(cursor);
      const seek = await this.pool.query<{ created_at: Date; id: string }>(
        `SELECT created_at, id FROM project_api_keys WHERE id = $1 AND project_id = $2`,
        [after, project],
      );
      const anchor = seek.rows[0];
      if (anchor === undefined) {
        throw fail();
      }
      const res = await this.pool.query<KeyRow>(
        `SELECT * FROM project_api_keys
         WHERE project_id = $1 AND (created_at, id) > ($2, $3)
         ORDER BY created_at, id LIMIT $4`,
        [project, anchor.created_at, anchor.id, size + 1],
      );
      rows = res.rows;
    }
    return pageEnd(rows, size, toKey, (row) => row.id);
  }

  async isKeyUsable(id: unknown, now: unknown): Promise<boolean> {
    const current = await this.getKey(id);
    if (current === undefined) {
      throw fail();
    }
    return isKeyRecordUsable(current, now);
  }

  async rotateKey(id: unknown, actor: unknown, now: unknown, graceMs: unknown): Promise<KeyRecord> {
    const current = await this.getKey(id);
    if (current === undefined) {
      throw fail();
    }
    const who = checkId(actor);
    const at = checkTime(now);
    const rotated = beginRotation(current, at, graceMs);
    return this.tx(async (client) => {
      const res = await client.query<KeyRow>(
        `UPDATE project_api_keys SET status = 'retiring', grace_until = $2
         WHERE id = $1 AND status = 'active' RETURNING *`,
        [rotated.id, new Date(rotated.graceUntil ?? at)],
      );
      const row = res.rows[0];
      if (row === undefined) {
        throw fail();
      }
      await this.insertAudit(client, { actor: who, action: "key.rotated", target: rotated.id, at });
      return toKey(row);
    });
  }

  async revokeKey(id: unknown, actor: unknown, now: unknown): Promise<KeyRecord> {
    const current = await this.getKey(id);
    if (current === undefined) {
      throw fail();
    }
    const who = checkId(actor);
    const at = checkTime(now);
    const revoked = revokeKeyRecord(current);
    if (revoked === current) {
      return current;
    }
    return this.tx(async (client) => {
      const res = await client.query<KeyRow>(
        `UPDATE project_api_keys SET status = 'revoked', grace_until = NULL
         WHERE id = $1 AND status <> 'revoked' RETURNING *`,
        [revoked.id],
      );
      const row = res.rows[0];
      if (row === undefined) {
        return current;
      }
      await this.insertAudit(client, { actor: who, action: "key.revoked", target: revoked.id, at });
      return toKey(row);
    });
  }

  async transition(
    ref: unknown,
    to: unknown,
    actor: unknown,
    now: unknown,
  ): Promise<TransitionResult & { readonly record: StoredProject }> {
    const current = await this.getProjectByRef(ref);
    if (current === undefined) {
      throw fail();
    }
    const result = transitionProject(current, to, actor, now);
    const changed = result.event !== null;
    const generation = current.generation + (changed ? 1 : 0);
    if (!changed) {
      return { record: current, event: null };
    }
    return this.tx(async (client) => {
      const res = await client.query<ProjectRow>(
        `UPDATE projects SET lifecycle = $2, generation = $3, updated_at = $4
         WHERE id = $1 RETURNING *`,
        [current.id, result.record.status, generation, new Date(result.record.updatedAt)],
      );
      const row = res.rows[0];
      if (row === undefined) {
        throw fail();
      }
      const event = result.event;
      if (event !== null) {
        await this.insertAudit(client, {
          actor: event.actor,
          action: event.action,
          target: event.target,
          at: event.at,
          from: event.from,
          to: event.to,
        });
      }
      return { record: toProject(row), event };
    });
  }

  async listAudit(): Promise<readonly AuditRecord[]> {
    const res = await this.pool.query<AuditRow>(`SELECT * FROM audit_events ORDER BY id`);
    return res.rows.map(toAudit);
  }

  async listAuditPage(limit: unknown, cursor?: unknown): Promise<Page<AuditRecord>> {
    const size = clampPageSize(limit);
    let rows: AuditRow[];
    if (cursor === undefined) {
      const res = await this.pool.query<AuditRow>(
        `SELECT * FROM audit_events ORDER BY id LIMIT $1`,
        [size + 1],
      );
      rows = res.rows;
    } else {
      const after = auditCursorId(cursor);
      const seek = await this.pool.query(`SELECT 1 FROM audit_events WHERE id = $1`, [after]);
      if (seek.rowCount === 0) {
        throw fail();
      }
      const res = await this.pool.query<AuditRow>(
        `SELECT * FROM audit_events WHERE id > $1 ORDER BY id LIMIT $2`,
        [after, size + 1],
      );
      rows = res.rows;
    }
    const items = rows.slice(0, size).map(toAudit);
    const more = rows.length > size;
    const last = rows[size - 1];
    return { items, nextCursor: more && last !== undefined ? encodeCursor([last.id]) : null };
  }
}

/** Shared keyset-page tail: `limit + 1` rows in, mapped items + raw id cursor out. */
function pageEnd<Row, T>(
  rows: readonly Row[],
  size: number,
  map: (row: Row) => T,
  idOf: (row: Row) => string,
): Page<T> {
  const items = rows.slice(0, size).map(map);
  const more = rows.length > size;
  const last = rows[size - 1];
  return { items, nextCursor: more && last !== undefined ? idOf(last) : null };
}

/** Decode the audit page cursor (a single numeric id) or fail closed. */
function auditCursorId(cursor: unknown): string {
  const values = decodeCursor(cursor);
  const seat = values.length === 1 ? values[0] : undefined;
  if (typeof seat !== "string" || seat.length === 0 || !/^[0-9]+$/.test(seat)) {
    throw fail();
  }
  return seat;
}
