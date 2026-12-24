/**
 * API key lifecycle — FR-API-011 (rotation wizard: create, migrate, verify,
 * retire) as executable spec.
 *
 * Pure state transitions over {@link KeyRecord}; time is an injected epoch
 * (`now`, docs/standards/TESTING.md §4 — no wall-clock reads, deterministic tests). Key
 * *material* (hashing, storage, last-used tracking) lives in the control
 * database and is deferred; this module owns the transition rules only:
 *
 * - `active` → `retiring` (grace window) → `revoked`; `revoke()` is
 *   idempotent, `beginRotation()` is strict (double rotation is a bug smell).
 * - A retiring key stays usable until `graceUntil` (migration window); a
 *   record without a grace deadline is never usable while retiring.
 * - Records are immutable values: every transition returns a new record.
 */

import { InputError } from "./errors.ts";
import type { ApiKeyKind } from "./keys.ts";

export type KeyStatus = "active" | "retiring" | "revoked";

/** Allow-list of key statuses (single source of truth for the wire contract). */
export const KEY_STATUSES: readonly KeyStatus[] = ["active", "retiring", "revoked"];

const MAX_ID_LENGTH = 128;
const MAX_NAME_LENGTH = 64;
const MAX_GRACE_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

export interface KeyRecord {
  readonly id: string;
  readonly projectId: string;
  readonly kind: ApiKeyKind;
  readonly name: string;
  readonly status: KeyStatus;
  readonly createdAt: number;
  readonly graceUntil: number | null;
  readonly lastUsedAt: number | null;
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

function checkKind(value: unknown): ApiKeyKind {
  if (value !== "publishable" && value !== "secret") {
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

/** Create a fresh active key record from untrusted input + injected time. */
export function createRecord(
  input: { id?: unknown; projectId?: unknown; kind?: unknown; name?: unknown },
  now: unknown,
): KeyRecord {
  if (typeof input !== "object" || input === null) {
    throw fail();
  }
  const at = checkTime(now);
  return {
    id: checkId(input.id),
    projectId: checkId(input.projectId),
    kind: checkKind(input.kind),
    name: checkName(input.name),
    status: "active",
    createdAt: at,
    graceUntil: null,
    lastUsedAt: null,
  };
}

/** Start rotation: active → retiring with a bounded grace window. */
export function beginRotation(record: KeyRecord, now: unknown, graceMs: unknown): KeyRecord {
  const at = checkTime(now);
  if (
    typeof graceMs !== "number" ||
    !Number.isInteger(graceMs) ||
    graceMs <= 0 ||
    graceMs > MAX_GRACE_MS
  ) {
    throw fail();
  }
  if (record.status !== "active") {
    throw fail();
  }
  return { ...record, status: "retiring", graceUntil: at + graceMs };
}

/** Revoke a key now. Idempotent: revoking a revoked key is a no-op success. */
export function revoke(record: KeyRecord): KeyRecord {
  if (record.status === "revoked") {
    return record;
  }
  return { ...record, status: "revoked", graceUntil: null };
}

/** Whether the key authorises traffic at `now` (grace-aware). */
export function isUsable(record: KeyRecord, now: unknown): boolean {
  const at = checkTime(now);
  if (record.status === "active") {
    return true;
  }
  if (record.status === "retiring") {
    return record.graceUntil !== null && at <= record.graceUntil;
  }
  return false;
}
