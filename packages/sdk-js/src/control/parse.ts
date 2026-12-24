/**
 * Fail-closed parsers for control-plane success bodies (SRS §11.2).
 *
 * Server responses are UNTRUSTED. Every accessor is bounded and type-checked;
 * anything unexpected throws `client.bad_response` instead of fabricating a
 * value (docs/standards/CODING_STANDARDS.md §6). This is the admin-SDK mirror of
 * `services/control-plane/src/dto.ts` and is pinned by the shared field
 * contract in `packages/schemas/control-plane.json`.
 */

import { KestrelSdkError } from "../errors.ts";
import { KEY_KINDS, KEY_STATUSES, PROJECT_STATUSES, PROJECT_TIERS } from "./types.ts";
import type {
  AuditEvent,
  KeyKind,
  KeyMetadata,
  KeyStatus,
  Org,
  Page,
  Project,
  ProjectStatus,
  ProjectTier,
  TransitionResult,
} from "./types.ts";

/** Upper bound on any single untrusted string (SEC-CODE-07). */
export const MAX_STRING_LENGTH = 4096;

function badResponse(what: string): KestrelSdkError {
  return new KestrelSdkError({
    code: "client.bad_response",
    message: `Malformed ${what} in the server response.`,
    requestId: "req_none",
    retryable: false,
  });
}

function asRecord(value: unknown, what: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw badResponse(what);
  }
  return value as Record<string, unknown>;
}

function reqString(record: Record<string, unknown>, key: string, what: string): string {
  const value = record[key];
  if (typeof value !== "string" || value.length === 0 || value.length > MAX_STRING_LENGTH) {
    throw badResponse(what);
  }
  return value;
}

function reqNumber(record: Record<string, unknown>, key: string, what: string): number {
  const value = record[key];
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw badResponse(what);
  }
  return value;
}

function reqNullableNumber(
  record: Record<string, unknown>,
  key: string,
  what: string,
): number | null {
  const value = record[key];
  if (value === null) {
    return null;
  }
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw badResponse(what);
  }
  return value;
}

function reqEnum<T extends string>(
  record: Record<string, unknown>,
  key: string,
  allowed: readonly T[],
  what: string,
): T {
  const value = reqString(record, key, what);
  if (!(allowed as readonly string[]).includes(value)) {
    throw badResponse(what);
  }
  return value as T;
}

function optEnum<T extends string>(
  record: Record<string, unknown>,
  key: string,
  allowed: readonly T[],
  what: string,
): T | undefined {
  if (!(key in record)) {
    return undefined;
  }
  return reqEnum(record, key, allowed, what);
}

/** Parse an organisation row. */
export function parseOrg(value: unknown): Org {
  const record = asRecord(value, "organisation");
  return {
    id: reqString(record, "id", "organisation"),
    name: reqString(record, "name", "organisation"),
    plan: reqString(record, "plan", "organisation"),
    created_at: reqNumber(record, "created_at", "organisation"),
  };
}

/** Parse a project row. */
export function parseProject(value: unknown): Project {
  const record = asRecord(value, "project");
  return {
    id: reqString(record, "id", "project"),
    org_id: reqString(record, "org_id", "project"),
    ref: reqString(record, "ref", "project"),
    name: reqString(record, "name", "project"),
    region: reqString(record, "region", "project"),
    tier: reqEnum<ProjectTier>(record, "tier", PROJECT_TIERS, "project"),
    lifecycle: reqEnum<ProjectStatus>(record, "lifecycle", PROJECT_STATUSES, "project"),
    generation: reqNumber(record, "generation", "project"),
    created_at: reqNumber(record, "created_at", "project"),
    updated_at: reqNumber(record, "updated_at", "project"),
  };
}

/** Parse an API-key metadata row (never key material). */
export function parseKey(value: unknown): KeyMetadata {
  const record = asRecord(value, "key");
  return {
    id: reqString(record, "id", "key"),
    project_id: reqString(record, "project_id", "key"),
    kind: reqEnum<KeyKind>(record, "kind", KEY_KINDS, "key"),
    name: reqString(record, "name", "key"),
    status: reqEnum<KeyStatus>(record, "status", KEY_STATUSES, "key"),
    created_at: reqNumber(record, "created_at", "key"),
    grace_until: reqNullableNumber(record, "grace_until", "key"),
    last_used_at: reqNullableNumber(record, "last_used_at", "key"),
  };
}

/** Parse an audit event; `from`/`to` are optional lifecycle fields. */
export function parseAudit(value: unknown): AuditEvent {
  const record = asRecord(value, "audit event");
  const event: {
    actor: string;
    action: string;
    target: string;
    at: number;
    from?: ProjectStatus;
    to?: ProjectStatus;
  } = {
    actor: reqString(record, "actor", "audit event"),
    action: reqString(record, "action", "audit event"),
    target: reqString(record, "target", "audit event"),
    at: reqNumber(record, "at", "audit event"),
  };
  const from = optEnum<ProjectStatus>(record, "from", PROJECT_STATUSES, "audit event");
  if (from !== undefined) {
    event.from = from;
  }
  const to = optEnum<ProjectStatus>(record, "to", PROJECT_STATUSES, "audit event");
  if (to !== undefined) {
    event.to = to;
  }
  return event;
}

/** Parse a transition result (`{ project, changed }`). */
export function parseTransition(value: unknown): TransitionResult {
  const record = asRecord(value, "transition");
  const changed = record["changed"];
  if (typeof changed !== "boolean") {
    throw badResponse("transition");
  }
  return { project: parseProject(record["project"]), changed };
}

/** Parse a keyset page, mapping each item through `item`. */
export function parsePage<T>(value: unknown, item: (raw: unknown) => T): Page<T> {
  const record = asRecord(value, "page");
  const rawItems = record["items"];
  if (!Array.isArray(rawItems)) {
    throw badResponse("page");
  }
  const items = rawItems.map((raw) => item(raw));
  const cursor = record["next_cursor"];
  if (cursor !== null && typeof cursor !== "string") {
    throw badResponse("page");
  }
  return { items, next_cursor: cursor };
}
