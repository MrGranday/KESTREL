/**
 * Control-plane admin API types — SRS §11.2 rows (wire-faithful, snake_case).
 *
 * These mirror `services/control-plane/src/dto.ts` field-for-field. They are
 * the shape the server returns, deliberately NOT camelCased: the admin SDK is
 * wire-faithful so a field rename in the SRS is visible here. The shared
 * field contract lives in `packages/schemas/control-plane.json` and is asserted
 * by both the control-plane mappers and this SDK's parsers.
 */

export const PROJECT_TIERS = ["S", "D", "E"] as const;
export type ProjectTier = (typeof PROJECT_TIERS)[number];

export const PROJECT_STATUSES = [
  "provisioning",
  "active",
  "suspended",
  "deleting",
  "deleted",
  "failed",
] as const;
export type ProjectStatus = (typeof PROJECT_STATUSES)[number];

export const KEY_KINDS = ["publishable", "secret"] as const;
export type KeyKind = (typeof KEY_KINDS)[number];

export const KEY_STATUSES = ["active", "retiring", "revoked"] as const;
export type KeyStatus = (typeof KEY_STATUSES)[number];

/** Organisation row (SRS §11.2 `organizations`). */
export interface Org {
  readonly id: string;
  readonly name: string;
  readonly plan: string;
  readonly created_at: number;
}

/** Project row (SRS §11.2 `projects`). */
export interface Project {
  readonly id: string;
  readonly org_id: string;
  readonly ref: string;
  readonly name: string;
  readonly region: string;
  readonly tier: ProjectTier;
  readonly lifecycle: ProjectStatus;
  readonly generation: number;
  readonly created_at: number;
  readonly updated_at: number;
}

/** API-key metadata row (SRS §11.2 `keys`). Never key material. */
export interface KeyMetadata {
  readonly id: string;
  readonly project_id: string;
  readonly kind: KeyKind;
  readonly name: string;
  readonly status: KeyStatus;
  readonly created_at: number;
  readonly grace_until: number | null;
  readonly last_used_at: number | null;
}

/** Audit-log row (SRS §11.1). `from`/`to` appear only on lifecycle events. */
export interface AuditEvent {
  readonly actor: string;
  readonly action: string;
  readonly target: string;
  readonly at: number;
  readonly from?: ProjectStatus;
  readonly to?: ProjectStatus;
}

/** Keyset-page envelope: a page of items plus an opaque continuation cursor. */
export interface Page<T> {
  readonly items: readonly T[];
  readonly next_cursor: string | null;
}

/** Result of a lifecycle transition (idempotent replays set `changed: false`). */
export interface TransitionResult {
  readonly project: Project;
  readonly changed: boolean;
}

/** Create-organisation body (POST /v1/orgs). */
export interface CreateOrgInput {
  readonly name: string;
  readonly plan?: string;
}

/** Create-project body (POST /v1/projects). */
export interface CreateProjectInput {
  readonly org_id: string;
  readonly name: string;
  readonly tier: ProjectTier;
  readonly region?: string;
  readonly ref?: string;
}

/** Create-key body (POST /v1/projects/:ref/keys). */
export interface CreateKeyInput {
  readonly kind: KeyKind;
  readonly name: string;
}

/** Transition body (POST /v1/projects/:ref/transition). */
export interface TransitionInput {
  readonly to: ProjectStatus;
  readonly actor: string;
}

/** Rotate body (POST /v1/keys/:id/rotate). */
export interface RotateKeyInput {
  readonly actor: string;
  readonly grace_ms: number;
}

/** Revoke body (POST /v1/keys/:id/revoke). */
export interface RevokeKeyInput {
  readonly actor: string;
}

/** Per-call options for reads and non-idempotent writes. */
export interface ControlRequestOptions {
  /** Abort the request (combined with the client timeout). */
  readonly signal?: AbortSignal | undefined;
}

/** Per-call options for idempotent writes (org/project/key creation). */
export interface MutationOptions extends ControlRequestOptions {
  /** Caller-supplied `Idempotency-Key`; generated when omitted. */
  readonly idempotencyKey?: string | undefined;
}

/** Pagination options for list endpoints. */
export interface ListOptions {
  /** Requested page size, 1..1000 (server clamps). */
  readonly pageSize?: number | undefined;
  /** Opaque cursor returned by a previous page's `next_cursor`. */
  readonly cursor?: string | undefined;
}

/** List options for projects, which additionally require an organisation. */
export interface ProjectListOptions extends ListOptions {
  readonly orgId: string;
}
