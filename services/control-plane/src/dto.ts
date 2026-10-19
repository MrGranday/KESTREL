/**
 * Control-plane response DTOs — wire shapes for SRS §11.2 rows.
 *
 * PROVISIONAL: the OpenAPI document did not yet pin success bodies, so these
 * DTOs mirror the SRS §11.2 column names verbatim (snake_case) and add no
 * fields. The control-plane's in-memory `ControlStore` is the stand-in until
 * the control database lands; when it does, only the mappers change.
 *
 * Field names are the contract: `id`, `org_id`, `ref`, `region`, `tier`,
 * `lifecycle`, `generation`, `created_at`, `updated_at` for projects;
 * `kind`, `status`, `grace_until`, `last_used_at` for keys. No key material.
 */

import type { ApiKeyKind } from "./keys.ts";
import type { KeyRecord, KeyStatus } from "./key-lifecycle.ts";
import type { ProjectStatus } from "./project-lifecycle.ts";
import type { AuditRecord, OrgRecord, ProjectTier, StoredProject } from "./store.ts";

/** Organisation row (SRS §11.2 `organizations`). */
export interface OrgDto {
  readonly id: string;
  readonly name: string;
  readonly plan: string;
  readonly created_at: number;
}

/** Project row (SRS §11.2 `projects`). */
export interface ProjectDto {
  readonly id: string;
  readonly org_id: string;
  readonly ref: string;
  readonly name: string;
  readonly region: string;
  readonly tier: ProjectTier;
  readonly lifecycle: ProjectStatus;
  /** Provisioning generation; bumps on every real lifecycle transition. */
  readonly generation: number;
  readonly created_at: number;
  readonly updated_at: number;
}

/** API-key metadata row (SRS §11.2 keys; FR-API-011). Never key material. */
export interface KeyDto {
  readonly id: string;
  readonly project_id: string;
  readonly kind: ApiKeyKind;
  readonly name: string;
  readonly status: KeyStatus;
  readonly created_at: number;
  /** Rotation grace deadline (ms epoch) for a retiring key, else null. */
  readonly grace_until: number | null;
  readonly last_used_at: number | null;
}

/**
 * Created-key response: the metadata plus the one-time `key` field
 * (FR-API-013/FR-PL-004). `key` carries the raw token on the FIRST creation
 * and is always `null` on an idempotent replay, because raw material is never
 * persisted (only its hash) — so it cannot be re-shown.
 */
export interface CreatedKeyDto extends KeyDto {
  readonly key: string | null;
}

/** Audit-log row (SRS §11.1 audit event). */
export interface AuditDto {
  readonly actor: string;
  readonly action: string;
  readonly target: string;
  readonly at: number;
  readonly from?: ProjectStatus;
  readonly to?: ProjectStatus;
}

/** Keyset-page envelope: the page plus the opaque continuation cursor. */
export interface ListDto<T> {
  readonly items: readonly T[];
  readonly next_cursor: string | null;
}

export function toOrg(record: OrgRecord): OrgDto {
  return {
    id: record.id,
    name: record.name,
    plan: record.plan,
    created_at: record.createdAt,
  };
}

export function toProject(record: StoredProject): ProjectDto {
  return {
    id: record.id,
    org_id: record.orgId,
    ref: record.ref,
    name: record.name,
    region: record.region,
    tier: record.tier,
    lifecycle: record.status,
    generation: record.generation,
    created_at: record.createdAt,
    updated_at: record.updatedAt,
  };
}

export function toKey(record: KeyRecord): KeyDto {
  return {
    id: record.id,
    project_id: record.projectId,
    kind: record.kind,
    name: record.name,
    status: record.status,
    created_at: record.createdAt,
    grace_until: record.graceUntil,
    last_used_at: record.lastUsedAt,
  };
}

export function toCreatedKey(record: KeyRecord, key: string | null): CreatedKeyDto {
  return { ...toKey(record), key };
}

export function toAudit(record: AuditRecord): AuditDto {
  const dto: {
    actor: string;
    action: string;
    target: string;
    at: number;
    from?: ProjectStatus;
    to?: ProjectStatus;
  } = {
    actor: record.actor,
    action: record.action,
    target: record.target,
    at: record.at,
  };
  if (record.from !== undefined) {
    dto.from = record.from;
  }
  if (record.to !== undefined) {
    dto.to = record.to;
  }
  return dto;
}

/** Map a store page of `T` into the wire envelope with a mapped item list. */
export function toList<T, U>(
  page: { readonly items: readonly T[]; readonly nextCursor: string | null },
  map: (item: T) => U,
  encodeCursor: (id: string) => string,
): ListDto<U> {
  return {
    items: page.items.map(map),
    next_cursor: page.nextCursor === null ? null : encodeCursor(page.nextCursor),
  };
}
