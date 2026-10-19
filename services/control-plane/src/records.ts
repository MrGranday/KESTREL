/**
 * Pure control-plane record primitives — shared by every `ControlStore`
 * implementation (in-memory stand-in and the Postgres repository).
 *
 * Everything here is side-effect free: input validation, bounds, id/ref
 * factories and the row shapes. Keeping it in one module means both stores
 * validate EXACTLY the same way, so the in-memory stand-in used by unit tests
 * and the DB-backed repository proven in CI cannot drift.
 *
 * Generated ids/refs are re-validated before use (generated is not trusted);
 * duplicate refs and unknown orgs fail closed; capacities fail closed.
 */

import { InputError } from "./errors.ts";
import type { ProjectRecord, ProjectStatus } from "./project-lifecycle.ts";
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
export const MAX_ORG_NAME = 128;
export const MAX_REGION = 32;
export const MAX_PLAN = 32;
export const MAX_ID = 128;
export const REF_LENGTH = 20;
export const REF_ALPHABET = "abcdefghijklmnopqrstuvwxyz0123456789";
export const REF_ATTEMPTS = 8;
/** SHA-256 hex digest length of a stored API-key hash (FR-API-013). */
export const KEY_HASH_LENGTH = 64;
/** Allow-list pattern for a stored key hash (lowercase hex). */
export const KEY_HASH_PATTERN = /^[0-9a-f]{64}$/;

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

export function fail(): InputError {
  return new InputError();
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

export function checkText(value: unknown, max: number): string {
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

export function checkId(value: unknown): string {
  return checkText(value, MAX_ID);
}

export function checkTime(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    throw fail();
  }
  return value;
}

/** Lowercase `[a-z0-9]` region token (shape only; the region list is data). */
export function checkRegion(value: unknown): string {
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

export function checkPlan(value: unknown): string {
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

export function checkTier(value: unknown): ProjectTier {
  if (value !== "S" && value !== "D" && value !== "E") {
    throw fail();
  }
  return value;
}

export function checkRef(value: unknown): ProjectRef {
  try {
    return parseProjectRef(value);
  } catch {
    throw fail();
  }
}

export function checkCapacity(size: number, max: number): void {
  if (size >= max) {
    throw fail();
  }
}

/** Validate a stored API-key hash (64 lowercase hex chars). */
export function checkKeyHash(value: unknown): string {
  if (typeof value !== "string" || !KEY_HASH_PATTERN.test(value)) {
    throw fail();
  }
  return value;
}

/** Validate a configured capacity bound (positive integer within `max`). */
export function checkBound(value: unknown, max: number): number {
  if (!Number.isInteger(value) || (value as number) <= 0 || (value as number) > max) {
    throw fail();
  }
  return value as number;
}

export function defaultNewId(): string {
  return crypto.randomUUID();
}

/** 20 CSPRNG chars; modulo bias is irrelevant for a non-secret ref. */
export function defaultNewRef(): string {
  const bytes = new Uint8Array(REF_LENGTH);
  crypto.getRandomValues(bytes);
  let out = "";
  for (const b of bytes) {
    out += REF_ALPHABET.charAt(b % REF_ALPHABET.length);
  }
  return out;
}
