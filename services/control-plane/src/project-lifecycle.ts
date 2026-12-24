/**
 * Project lifecycle — FR-PL-001..008, FR-OP-001 (partial, transition rules).
 *
 * Pure state machine over {@link ProjectRecord}; time is an injected epoch
 * (`now`, docs/standards/TESTING.md §4 — no wall-clock reads, deterministic tests).
 * Persistence, the operator reconciler, and the audit store live outside
 * this module (control database, deferred); this module owns the rules:
 *
 * - `provisioning` → `active` | `failed`; `failed` → `provisioning` (retry)
 *   | `deleting`; `active` ↔ `suspended`; `active`/`suspended` → `deleting`;
 *   `deleting` → `deleted`; `deleted` is terminal.
 * - Same-state requests are idempotent no-ops (retry-safe reconcilers,
 *   docs/standards/CODING_STANDARDS.md §6) and emit NO audit event — replays must not spam
 *   the audit log.
 * - Every real transition returns an {@link AuditEvent} descriptor the
 *   future audit writer persists (SEC-LOG-02 groundwork: actor, action,
 *   target, timestamp); nothing is written here.
 * - Records are immutable values: every transition returns a new record.
 */

import { InputError } from "./errors.ts";

export type ProjectStatus =
  "provisioning" | "active" | "suspended" | "deleting" | "deleted" | "failed";

export const PROJECT_STATUSES: readonly ProjectStatus[] = [
  "provisioning",
  "active",
  "suspended",
  "deleting",
  "deleted",
  "failed",
];

const MAX_ID_LENGTH = 128;
const MAX_NAME_LENGTH = 64;

export interface ProjectRecord {
  readonly id: string;
  readonly orgId: string;
  readonly name: string;
  readonly status: ProjectStatus;
  readonly createdAt: number;
  readonly updatedAt: number;
}

/** Audit descriptor for one lifecycle transition (persisted elsewhere). */
export interface AuditEvent {
  readonly actor: string;
  readonly action: string;
  readonly target: string;
  readonly at: number;
  readonly from: ProjectStatus;
  readonly to: ProjectStatus;
}

export interface TransitionResult {
  readonly record: ProjectRecord;
  /** Null on idempotent replays (no state change, nothing to audit). */
  readonly event: AuditEvent | null;
}

function fail(): InputError {
  return new InputError();
}

function checkId(value: unknown): string {
  if (typeof value !== "string" || value.length === 0 || value.length > MAX_ID_LENGTH) {
    throw fail();
  }
  return value;
}

function checkName(value: unknown): string {
  if (typeof value !== "string" || value.length === 0 || value.length > MAX_NAME_LENGTH) {
    throw fail();
  }
  return value;
}

function checkTime(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    throw fail();
  }
  return value;
}

function checkStatus(value: unknown): ProjectStatus {
  if (typeof value !== "string" || !(PROJECT_STATUSES as readonly string[]).includes(value)) {
    throw fail();
  }
  return value as ProjectStatus;
}

/** Allowed next states per current state (terminal states map to empty). */
const ALLOWED: Record<ProjectStatus, readonly ProjectStatus[]> = {
  provisioning: ["active", "failed"],
  active: ["suspended", "deleting"],
  suspended: ["active", "deleting"],
  deleting: ["deleted"],
  deleted: [],
  failed: ["provisioning", "deleting"],
};

/** Create a fresh provisioning project from untrusted input + injected time. */
export function createProject(
  input: { id?: unknown; orgId?: unknown; name?: unknown } | null,
  now: unknown,
): ProjectRecord {
  if (typeof input !== "object" || input === null) {
    throw fail();
  }
  const at = checkTime(now);
  return {
    id: checkId(input.id),
    orgId: checkId(input.orgId),
    name: checkName(input.name),
    status: "provisioning",
    createdAt: at,
    updatedAt: at,
  };
}

/**
 * Move a project to `to` at `now`, attributed to `actor`. Same-state is an
 * idempotent no-op (returns the record, null event). Anything not in
 * {@link ALLOWED} throws — including every exit from terminal `deleted`.
 */
export function transitionProject(
  record: ProjectRecord,
  to: unknown,
  actor: unknown,
  now: unknown,
): TransitionResult {
  const target = checkStatus(to);
  const at = checkTime(now);
  if (typeof actor !== "string" || actor.length === 0 || actor.length > MAX_ID_LENGTH) {
    throw fail();
  }
  if (target === record.status) {
    return { record, event: null };
  }
  if (!ALLOWED[record.status].includes(target)) {
    throw fail();
  }
  return {
    record: { ...record, status: target, updatedAt: at },
    event: {
      actor,
      action: `project.${target}`,
      target: record.id,
      at,
      from: record.status,
      to: target,
    },
  };
}
