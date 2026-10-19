/**
 * Control-plane store contract + in-memory implementation — P1-E02-T01
 * (partial), SRS §11.1/§11.2.
 *
 * {@link ControlStore} is the async contract the HTTP layer depends on; the
 * in-memory {@link InMemoryControlStore} is a deterministic stand-in used by
 * unit tests (injected id/ref factories and injected time), and
 * `PgControlStore` (`pg-store.ts`) is the durable Postgres repository proven
 * in CI. Both share the pure validation/record primitives in `records.ts`, so
 * they cannot drift.
 *
 * The methods are async because the durable implementation is I/O-bound;
 * callers must `await`. The in-memory implementation does no I/O, so its
 * methods are thin wrappers that run the pure logic synchronously and surface
 * a synchronous validation throw as a rejected promise (so callers can treat
 * both implementations uniformly via `await` / `assert.rejects`).
 *
 * Lifecycle rules live in `project-lifecycle.ts`; this module owns only
 * storage, referential and uniqueness checks (`ref` unique, `org_id` must
 * exist), the audit log, and bounds.
 */

import {
  beginRotation,
  createRecord as createKeyRecord,
  isUsable as isKeyRecordUsable,
  revoke as revokeKeyRecord,
  type KeyRecord,
} from "./key-lifecycle.ts";
import { clampPageSize, decodeCursor, encodeCursor } from "./pagination.ts";
import { createProject, transitionProject, type TransitionResult } from "./project-lifecycle.ts";
import type { ProjectRef } from "./refs.ts";
import {
  DEFAULT_REGION,
  MAX_AUDIT,
  MAX_KEYS,
  MAX_ORG_NAME,
  MAX_ORGS,
  MAX_PROJECTS,
  REF_ATTEMPTS,
  checkBound,
  checkCapacity,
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

// Re-exported for existing importers (dto.ts, tests); the definitions live in
// records.ts so every store implementation shares them.
export {
  DEFAULT_REGION,
  MAX_AUDIT,
  MAX_ID,
  MAX_KEYS,
  MAX_ORG_NAME,
  MAX_ORGS,
  MAX_PLAN,
  MAX_PROJECTS,
  PROJECT_TIERS,
  checkBound,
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
} from "./records.ts";
export type { AuditRecord, OrgRecord, Page, ProjectTier, StoredProject } from "./records.ts";

export interface ControlStoreOptions {
  /** Id factory (default: `crypto.randomUUID()`, a v4 id like `gen_random_uuid()`). */
  readonly newId?: () => string;
  /** Ref factory (default: 20 CSPRNG chars from `[a-z0-9]`). */
  readonly newRef?: () => string;
  readonly maxOrgs?: number;
  readonly maxProjects?: number;
  readonly maxKeys?: number;
  readonly maxAudit?: number;
}

/**
 * Async control-plane store contract. Every implementation (in-memory or
 * Postgres) validates identically and fails closed on bad input; callers
 * `await` every method.
 */
export interface ControlStore {
  createOrg(input: unknown, now: unknown): Promise<OrgRecord>;
  getOrg(id: unknown): Promise<OrgRecord | undefined>;
  listOrgs(limit: unknown, cursor?: unknown): Promise<Page<OrgRecord>>;
  createProject(input: unknown, now: unknown): Promise<StoredProject>;
  getProjectByRef(ref: unknown): Promise<StoredProject | undefined>;
  listProjects(orgId: unknown, limit: unknown, cursor?: unknown): Promise<Page<StoredProject>>;
  createKey(input: unknown, now: unknown): Promise<KeyRecord>;
  getKey(id: unknown): Promise<KeyRecord | undefined>;
  /** Look up a key by the SHA-256 hex of its issued token (FR-API-013). */
  getKeyByHash(hash: unknown): Promise<KeyRecord | undefined>;
  listKeys(projectId: unknown, limit: unknown, cursor?: unknown): Promise<Page<KeyRecord>>;
  isKeyUsable(id: unknown, now: unknown): Promise<boolean>;
  rotateKey(id: unknown, actor: unknown, now: unknown, graceMs: unknown): Promise<KeyRecord>;
  revokeKey(id: unknown, actor: unknown, now: unknown): Promise<KeyRecord>;
  transition(
    ref: unknown,
    to: unknown,
    actor: unknown,
    now: unknown,
  ): Promise<TransitionResult & { readonly record: StoredProject }>;
  listAudit(): Promise<readonly AuditRecord[]>;
  listAuditPage(limit: unknown, cursor?: unknown): Promise<Page<AuditRecord>>;
}

/** Run a synchronous body, surfacing a throw as a rejected promise. */
function runSync<T>(body: () => T): Promise<T> {
  try {
    return Promise.resolve(body());
  } catch (error) {
    return Promise.reject(error instanceof Error ? error : new Error(String(error)));
  }
}

export class InMemoryControlStore implements ControlStore {
  private readonly orgs = new Map<string, OrgRecord>();
  private readonly byRef = new Map<string, StoredProject>();
  private readonly byId = new Map<string, StoredProject>();
  private readonly keys = new Map<string, KeyRecord>();
  private readonly keyHashToId = new Map<string, string>();
  private readonly auditLog: AuditRecord[] = [];
  private readonly newId: () => string;
  private readonly newRef: () => string;
  private readonly maxOrgs: number;
  private readonly maxProjects: number;
  private readonly maxKeys: number;
  private readonly maxAudit: number;

  constructor(options: ControlStoreOptions = {}) {
    this.newId = options.newId ?? defaultNewId;
    this.newRef = options.newRef ?? defaultNewRef;
    this.maxOrgs = checkBound(options.maxOrgs ?? MAX_ORGS, MAX_ORGS);
    this.maxProjects = checkBound(options.maxProjects ?? MAX_PROJECTS, MAX_PROJECTS);
    this.maxKeys = checkBound(options.maxKeys ?? MAX_KEYS, MAX_KEYS);
    this.maxAudit = checkBound(options.maxAudit ?? MAX_AUDIT, MAX_AUDIT);
  }

  /** Create an organisation from untrusted input at injected time `now`. */
  createOrg(input: unknown, now: unknown): Promise<OrgRecord> {
    return runSync(() => {
      if (!isRecord(input)) {
        throw fail();
      }
      const name = checkText(input.name, MAX_ORG_NAME);
      const plan = checkPlan(input.plan);
      const at = checkTime(now);
      checkCapacity(this.orgs.size, this.maxOrgs);
      const id = checkId(this.newId());
      if (this.orgs.has(id)) {
        throw fail();
      }
      const org: OrgRecord = { id, name, plan, createdAt: at };
      this.orgs.set(id, org);
      this.record({ actor: "system", action: "org.created", target: id, at });
      return org;
    });
  }

  getOrg(id: unknown): Promise<OrgRecord | undefined> {
    return runSync(() => this.orgById(id));
  }

  /** Insertion-ordered page of organisations with a keyset cursor (last id). */
  listOrgs(limit: unknown, cursor?: unknown): Promise<Page<OrgRecord>> {
    return runSync(() => {
      const size = clampPageSize(limit);
      const after = cursor === undefined ? null : checkId(cursor);
      const all = [...this.orgs.values()];
      const start = after === null ? 0 : all.findIndex((org) => org.id === after) + 1;
      if (after !== null && start === 0) {
        throw fail();
      }
      const items = all.slice(start, start + size);
      const last = items.at(-1);
      const more = start + items.length < all.length;
      return { items, nextCursor: more && last !== undefined ? last.id : null };
    });
  }

  /**
   * Create a project under an existing org. The public `ref` is generated
   * (unique) unless the caller supplies one; the lifecycle starts at
   * `provisioning` with `generation = 1`.
   */
  createProject(input: unknown, now: unknown): Promise<StoredProject> {
    return runSync(() => {
      if (!isRecord(input)) {
        throw fail();
      }
      const orgId = checkId(input.orgId);
      if (!this.orgs.has(orgId)) {
        throw fail();
      }
      const region = checkRegion(input.region ?? DEFAULT_REGION);
      const tier = checkTier(input.tier);
      const at = checkTime(now);
      checkCapacity(this.byId.size, this.maxProjects);
      const ref = input.ref === undefined ? this.allocateRef() : checkRef(input.ref);
      if (this.byRef.has(ref)) {
        throw fail();
      }
      const id = checkId(this.newId());
      if (this.byId.has(id)) {
        throw fail();
      }
      const base = createProject({ id, orgId, name: input.name }, at);
      const project: StoredProject = { ...base, ref, region, tier, generation: 1 };
      this.byRef.set(ref, project);
      this.byId.set(id, project);
      this.record({ actor: "system", action: "project.created", target: id, at });
      return project;
    });
  }

  getProjectByRef(ref: unknown): Promise<StoredProject | undefined> {
    return runSync(() => this.projectByRef(ref));
  }

  /**
   * Insertion-ordered page of one organisation's projects (keyset cursor =
   * last project id). The organisation must exist and a cursor must name a
   * project that belongs to it (a foreign or unknown id fails closed),
   * mirroring {@link listOrgs}.
   */
  listProjects(orgId: unknown, limit: unknown, cursor?: unknown): Promise<Page<StoredProject>> {
    return runSync(() => {
      const org = checkId(orgId);
      if (!this.orgs.has(org)) {
        throw fail();
      }
      const size = clampPageSize(limit);
      const after = cursor === undefined ? null : checkId(cursor);
      const all = [...this.byId.values()].filter((project) => project.orgId === org);
      const start = after === null ? 0 : all.findIndex((project) => project.id === after) + 1;
      if (after !== null && start === 0) {
        throw fail();
      }
      const items = all.slice(start, start + size);
      const last = items.at(-1);
      const more = start + items.length < all.length;
      return { items, nextCursor: more && last !== undefined ? last.id : null };
    });
  }

  /**
   * Create API-key metadata for an existing project (SRS §11.2 key metadata;
   * FR-API-011/FR-PL-004). The optional `input.keyHash` is the SHA-256 hex of
   * the issued token (FR-API-013): the raw material is never stored, only the
   * hash, and a duplicate hash fails closed. The id is generated and
   * re-validated; the referenced project must exist (fail closed).
   */
  createKey(input: unknown, now: unknown): Promise<KeyRecord> {
    return runSync(() => {
      if (!isRecord(input)) {
        throw fail();
      }
      const projectId = checkId(input.projectId);
      if (!this.byId.has(projectId)) {
        throw fail();
      }
      const keyHash = input.keyHash === undefined ? null : checkKeyHash(input.keyHash);
      if (keyHash !== null && this.keyHashToId.has(keyHash)) {
        throw fail();
      }
      const at = checkTime(now);
      checkCapacity(this.keys.size, this.maxKeys);
      const id = checkId(this.newId());
      if (this.keys.has(id)) {
        throw fail();
      }
      const key = createKeyRecord({ id, projectId, kind: input.kind, name: input.name }, at);
      this.keys.set(key.id, key);
      if (keyHash !== null) {
        this.keyHashToId.set(keyHash, key.id);
      }
      this.record({ actor: "system", action: "key.created", target: key.id, at });
      return key;
    });
  }

  getKey(id: unknown): Promise<KeyRecord | undefined> {
    return runSync(() => this.keyById(id));
  }

  /** Resolve a key by the hash of its issued token (unknown hash = absent). */
  getKeyByHash(hash: unknown): Promise<KeyRecord | undefined> {
    return runSync(() => {
      const digest = checkKeyHash(hash);
      const id = this.keyHashToId.get(digest);
      return id === undefined ? undefined : this.keys.get(id);
    });
  }

  /**
   * Insertion-ordered page of one project's keys (keyset cursor = last key
   * id). The project must exist and a cursor must name a key that belongs to
   * it (a foreign or unknown id fails closed).
   */
  listKeys(projectId: unknown, limit: unknown, cursor?: unknown): Promise<Page<KeyRecord>> {
    return runSync(() => {
      const project = checkId(projectId);
      if (!this.byId.has(project)) {
        throw fail();
      }
      const size = clampPageSize(limit);
      const after = cursor === undefined ? null : checkId(cursor);
      const all = [...this.keys.values()].filter((key) => key.projectId === project);
      const start = after === null ? 0 : all.findIndex((key) => key.id === after) + 1;
      if (after !== null && start === 0) {
        throw fail();
      }
      const items = all.slice(start, start + size);
      const last = items.at(-1);
      const more = start + items.length < all.length;
      return { items, nextCursor: more && last !== undefined ? last.id : null };
    });
  }

  /** Whether a known key authorises traffic at `now` (grace-aware). */
  isKeyUsable(id: unknown, now: unknown): Promise<boolean> {
    return runSync(() => {
      const current = this.keyById(id);
      if (current === undefined) {
        throw fail();
      }
      return isKeyRecordUsable(current, now);
    });
  }

  /**
   * Start rotation (FR-API-011): active → retiring with a bounded grace
   * window. The key must exist and be active (double rotation fails closed).
   */
  rotateKey(id: unknown, actor: unknown, now: unknown, graceMs: unknown): Promise<KeyRecord> {
    return runSync(() => {
      const current = this.keyById(id);
      if (current === undefined) {
        throw fail();
      }
      const who = checkId(actor);
      const at = checkTime(now);
      const rotated = beginRotation(current, at, graceMs);
      this.keys.set(rotated.id, rotated);
      this.record({ actor: who, action: "key.rotated", target: rotated.id, at });
      return rotated;
    });
  }

  /**
   * Revoke a key now. Idempotent: revoking an already-revoked key is a no-op
   * success and writes no second audit record.
   */
  revokeKey(id: unknown, actor: unknown, now: unknown): Promise<KeyRecord> {
    return runSync(() => {
      const current = this.keyById(id);
      if (current === undefined) {
        throw fail();
      }
      const who = checkId(actor);
      const at = checkTime(now);
      const revoked = revokeKeyRecord(current);
      if (revoked !== current) {
        this.keys.set(revoked.id, revoked);
        this.record({ actor: who, action: "key.revoked", target: revoked.id, at });
      }
      return revoked;
    });
  }

  /**
   * Apply a lifecycle transition to the project with public `ref`. Real
   * transitions bump `generation` and append an audit record; idempotent
   * same-state replays change nothing (no audit spam, no generation bump).
   */
  transition(
    ref: unknown,
    to: unknown,
    actor: unknown,
    now: unknown,
  ): Promise<TransitionResult & { readonly record: StoredProject }> {
    return runSync(() => {
      const current = this.projectByRef(ref);
      if (current === undefined) {
        throw fail();
      }
      const result = transitionProject(current, to, actor, now);
      const changed = result.event !== null;
      const record: StoredProject = {
        ...current,
        ...result.record,
        ref: current.ref,
        region: current.region,
        tier: current.tier,
        generation: current.generation + (changed ? 1 : 0),
      };
      this.byRef.set(record.ref, record);
      this.byId.set(record.id, record);
      if (result.event !== null) {
        const event = result.event;
        this.record({
          actor: event.actor,
          action: event.action,
          target: event.target,
          at: event.at,
          from: event.from,
          to: event.to,
        });
      }
      return { record, event: result.event };
    });
  }

  /** Snapshot of the audit log, oldest first (bounded ring, drop-oldest). */
  listAudit(): Promise<readonly AuditRecord[]> {
    return runSync(() => [...this.auditLog]);
  }

  /**
   * Insertion-ordered page of the audit log (oldest first; the log is a bounded
   * drop-oldest ring, so `limit+1` items are fetched and only `limit` returned).
   * The cursor names the positional index of the last returned row; a cursor
   * that does not name a current row (unknown/malformed/out of range) fails
   * closed, mirroring the other paged reads. Because the cursor is positional,
   * once the ring starts dropping oldest rows a held cursor can shift — callers
   * resume from an immediately-preceding page (the HTTP layer does).
   */
  listAuditPage(limit: unknown, cursor?: unknown): Promise<Page<AuditRecord>> {
    return runSync(() => {
      const size = clampPageSize(limit);
      const start = cursor === undefined ? 0 : this.auditSeat(cursor);
      const items = this.auditLog.slice(start, start + size);
      const more = start + items.length < this.auditLog.length;
      return { items, nextCursor: more ? encodeCursor([start + items.length - 1]) : null };
    });
  }

  private orgById(id: unknown): OrgRecord | undefined {
    return this.orgs.get(checkId(id));
  }

  private projectByRef(ref: unknown): StoredProject | undefined {
    return this.byRef.get(checkRef(ref));
  }

  private keyById(id: unknown): KeyRecord | undefined {
    return this.keys.get(checkId(id));
  }

  private auditSeat(cursor: unknown): number {
    const values = decodeCursor(cursor);
    const seat = values.length === 1 ? values[0] : undefined;
    if (
      !Number.isInteger(seat) ||
      (seat as number) < 0 ||
      (seat as number) >= this.auditLog.length
    ) {
      throw fail();
    }
    return (seat as number) + 1;
  }

  private allocateRef(): ProjectRef {
    for (let attempt = 0; attempt < REF_ATTEMPTS; attempt += 1) {
      const candidate = checkRef(this.newRef());
      if (!this.byRef.has(candidate)) {
        return candidate;
      }
    }
    throw fail();
  }

  private record(entry: AuditRecord): void {
    if (this.auditLog.length >= this.maxAudit) {
      this.auditLog.shift();
    }
    this.auditLog.push(entry);
  }
}
