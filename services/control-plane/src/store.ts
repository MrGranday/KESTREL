/**
 * In-memory control-plane store — P1-E02-T01 (partial), SRS §11.1/§11.2.
 *
 * Faithful to the SRS control-plane schema excerpt: organisations
 * (`id`, `name`, `plan`, `created_at`) and projects (`id`, `org_id`, `ref`,
 * `region`, `tier`, `lifecycle`, `generation`, `created_at`). Lifecycle rules
 * live in `project-lifecycle.ts`; this module owns only storage, referential
 * and uniqueness checks (`ref` unique, `org_id` must exist), the audit log,
 * and bounds. Persistence is the control database (deferred): everything here
 * is a deterministic in-memory stand-in with injected id/ref factories and
 * injected time (`now`).
 *
 * Generated ids/refs are re-validated before use (generated is not trusted);
 * duplicate refs and unknown orgs fail closed; capacities fail closed.
 */

import { InputError } from "./errors.ts";
import {
  beginRotation,
  createRecord as createKeyRecord,
  isUsable as isKeyRecordUsable,
  revoke as revokeKeyRecord,
  type KeyRecord,
} from "./key-lifecycle.ts";
import { clampPageSize, decodeCursor, encodeCursor } from "./pagination.ts";
import {
  createProject,
  transitionProject,
  type ProjectRecord,
  type ProjectStatus,
  type TransitionResult,
} from "./project-lifecycle.ts";
import { parseProjectRef, type ProjectRef } from "./refs.ts";

/** Supported project tiers (SRS §11.2 `tier IN ('S','D','E')`). */
export type ProjectTier = "S" | "D" | "E";
export const PROJECT_TIERS: readonly ProjectTier[] = ["S", "D", "E"];

/** Default first managed region (ADR-009); regions are shape-validated only. */
export const DEFAULT_REGION = "eu-central-1";

export const MAX_ORGS = 100_000;
export const MAX_PROJECTS = 1_000_000;
export const MAX_KEYS = 1_000_000;
export const MAX_AUDIT = 1_000_000;
const MAX_ORG_NAME = 128;
const MAX_REGION = 32;
const MAX_PLAN = 32;
const MAX_ID = 128;
const REF_LENGTH = 20;
const REF_ALPHABET = "abcdefghijklmnopqrstuvwxyz0123456789";
const REF_ATTEMPTS = 8;

/** Stored organisation row (SRS §11.2 `organizations`). */
export interface OrgRecord {
  readonly id: string;
  readonly name: string;
  readonly plan: string;
  readonly createdAt: number;
}

/** Project row plus the lifecycle record (SRS §11.2 `projects`). */
export interface StoredProject extends ProjectRecord {
  readonly ref: ProjectRef;
  readonly region: string;
  readonly tier: ProjectTier;
  readonly generation: number;
}

/** One audit-log entry (SRS §11.1 audit event: actor/action/target/time). */
export interface AuditRecord {
  readonly actor: string;
  readonly action: string;
  readonly target: string;
  readonly at: number;
  readonly from?: ProjectStatus;
  readonly to?: ProjectStatus;
}

/** Result of a page read: the page plus an opaque continuation cursor. */
export interface Page<T> {
  readonly items: readonly T[];
  readonly nextCursor: string | null;
}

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

function fail(): InputError {
  return new InputError();
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function checkText(value: unknown, max: number): string {
  if (typeof value !== "string" || value.length === 0 || value.length > max) {
    throw fail();
  }
  for (const ch of value) {
    const code = ch.codePointAt(0) ?? 0;
    if (code < 0x20 || code > 0x7e) {
      throw fail();
    }
  }
  return value;
}

function checkId(value: unknown): string {
  return checkText(value, MAX_ID);
}

function checkTime(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    throw fail();
  }
  return value;
}

/** Lowercase `[a-z0-9]` region token (shape only; the region list is data). */
function checkRegion(value: unknown): string {
  if (typeof value !== "string" || value.length === 0 || value.length > MAX_REGION) {
    throw fail();
  }
  for (const ch of value) {
    const ok = (ch >= "a" && ch <= "z") || (ch >= "0" && ch <= "9") || ch === "-";
    if (!ok) {
      throw fail();
    }
  }
  return value;
}

function checkPlan(value: unknown): string {
  if (value === undefined) {
    return "free";
  }
  if (typeof value !== "string" || value.length === 0 || value.length > MAX_PLAN) {
    throw fail();
  }
  for (const ch of value) {
    const ok = (ch >= "a" && ch <= "z") || (ch >= "0" && ch <= "9") || ch === "_" || ch === "-";
    if (!ok) {
      throw fail();
    }
  }
  return value;
}

function checkTier(value: unknown): ProjectTier {
  if (value !== "S" && value !== "D" && value !== "E") {
    throw fail();
  }
  return value;
}

function checkRef(value: unknown): ProjectRef {
  try {
    return parseProjectRef(value);
  } catch {
    throw fail();
  }
}

function checkCapacity(size: number, max: number): void {
  if (size >= max) {
    throw fail();
  }
}

function defaultNewId(): string {
  return crypto.randomUUID();
}

/** 20 CSPRNG chars; modulo bias is irrelevant for a non-secret ref. */
function defaultNewRef(): string {
  const bytes = new Uint8Array(REF_LENGTH);
  crypto.getRandomValues(bytes);
  let out = "";
  for (const b of bytes) {
    out += REF_ALPHABET.charAt(b % REF_ALPHABET.length);
  }
  return out;
}

export class ControlStore {
  private readonly orgs = new Map<string, OrgRecord>();
  private readonly byRef = new Map<string, StoredProject>();
  private readonly byId = new Map<string, StoredProject>();
  private readonly keys = new Map<string, KeyRecord>();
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
  createOrg(input: unknown, now: unknown): OrgRecord {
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
  }

  getOrg(id: unknown): OrgRecord | undefined {
    return this.orgs.get(checkId(id));
  }

  /** Insertion-ordered page of organisations with a keyset cursor (last id). */
  listOrgs(limit: unknown, cursor?: unknown): Page<OrgRecord> {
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
  }

  /**
   * Create a project under an existing org. The public `ref` is generated
   * (unique) unless the caller supplies one; the lifecycle starts at
   * `provisioning` with `generation = 1`.
   */
  createProject(input: unknown, now: unknown): StoredProject {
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
  }

  getProjectByRef(ref: unknown): StoredProject | undefined {
    return this.byRef.get(checkRef(ref));
  }

  /**
   * Insertion-ordered page of one organisation's projects (keyset cursor =
   * last project id). The organisation must exist and a cursor must name a
   * project that belongs to it (a foreign or unknown id fails closed),
   * mirroring {@link listOrgs}.
   */
  listProjects(orgId: unknown, limit: unknown, cursor?: unknown): Page<StoredProject> {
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
  }

  /**
   * Create API-key metadata for an existing project (SRS §11.2 key metadata;
   * FR-API-011/FR-PL-004). Material (hashing, prefix secret) is never stored
   * here — only the metadata the lifecycle transitions operate on. The id is
   * generated and re-validated; the referenced project must exist (fail closed).
   */
  createKey(input: unknown, now: unknown): KeyRecord {
    if (!isRecord(input)) {
      throw fail();
    }
    const projectId = checkId(input.projectId);
    if (!this.byId.has(projectId)) {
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
    this.record({ actor: "system", action: "key.created", target: key.id, at });
    return key;
  }

  getKey(id: unknown): KeyRecord | undefined {
    return this.keys.get(checkId(id));
  }

  /**
   * Insertion-ordered page of one project's keys (keyset cursor = last key
   * id). The project must exist and a cursor must name a key that belongs to
   * it (a foreign or unknown id fails closed).
   */
  listKeys(projectId: unknown, limit: unknown, cursor?: unknown): Page<KeyRecord> {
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
  }

  /** Whether a known key authorises traffic at `now` (grace-aware). */
  isKeyUsable(id: unknown, now: unknown): boolean {
    const current = this.getKey(id);
    if (current === undefined) {
      throw fail();
    }
    return isKeyRecordUsable(current, now);
  }

  /**
   * Start rotation (FR-API-011): active → retiring with a bounded grace
   * window. The key must exist and be active (double rotation fails closed).
   */
  rotateKey(id: unknown, actor: unknown, now: unknown, graceMs: unknown): KeyRecord {
    const current = this.getKey(id);
    if (current === undefined) {
      throw fail();
    }
    const who = checkId(actor);
    const at = checkTime(now);
    const rotated = beginRotation(current, at, graceMs);
    this.keys.set(rotated.id, rotated);
    this.record({ actor: who, action: "key.rotated", target: rotated.id, at });
    return rotated;
  }

  /**
   * Revoke a key now. Idempotent: revoking an already-revoked key is a no-op
   * success and writes no second audit record.
   */
  revokeKey(id: unknown, actor: unknown, now: unknown): KeyRecord {
    const current = this.getKey(id);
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
  ): TransitionResult & { readonly record: StoredProject } {
    const current = this.getProjectByRef(ref);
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
  }

  /** Snapshot of the audit log, oldest first (bounded ring, drop-oldest). */
  listAudit(): readonly AuditRecord[] {
    return [...this.auditLog];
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
  listAuditPage(limit: unknown, cursor?: unknown): Page<AuditRecord> {
    const size = clampPageSize(limit);
    const start = cursor === undefined ? 0 : this.auditSeat(cursor);
    const items = this.auditLog.slice(start, start + size);
    const more = start + items.length < this.auditLog.length;
    return { items, nextCursor: more ? encodeCursor([start + items.length - 1]) : null };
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

function checkBound(value: unknown, max: number): number {
  if (!Number.isInteger(value) || (value as number) <= 0 || (value as number) > max) {
    throw fail();
  }
  return value as number;
}
