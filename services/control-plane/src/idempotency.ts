/**
 * Idempotency store — SRS §11.4 (`Idempotency-Key` header on POST/PATCH, 24 h
 * replay window), FR-PL-003 (lifecycle transitions idempotent).
 *
 * Pure, in-memory, deterministic: time is injected (`now`, TESTING.md §4).
 * HTTP mapping and persistence live elsewhere; this module owns the rules:
 *
 * - `scope` + `key` identifies one logical operation (SRS §15 stores keys per
 *   project: `UNIQUE (project_id, idempotency_key)`).
 * - First `begin` for a key → `started`; the caller runs the operation, then
 *   calls `complete` with the response to store.
 * - Replaying a completed key with the SAME request hash returns the stored
 *   response and does NOT re-run side effects.
 * - Reusing a key with a DIFFERENT request hash → `conflict` (fail closed:
 *   the same key must not silently mean two different requests).
 * - A key begun but not yet completed (in flight) → `in_progress`.
 * - A failed operation releases its in-flight claim with `abort` so a retry
 *   re-runs; a completed key is never un-done (replay stays authoritative).
 * - Entries expire after the window; a stale key behaves like a fresh one.
 * - The map is bounded ([`MAX_ENTRIES`]): expired entries are pruned first,
 *   then the oldest insertion is evicted (no unbounded growth from hostile
 *   keys, SEC-CODE-07).
 *
 * Invalid arguments throw {@link InputError} (client-safe, `control.bad_request`).
 *
 * NOTE (reviewed): the eslint-security "possible timing attack" warning on the
 * request-hash comparison is a false positive — the hash is not secret (it
 * identifies the request body, and a mismatch is a client error, not an auth
 * decision). The rule stays ON (AGENT.md §8).
 */

import { InputError } from "./errors.ts";

/** Default replay window: 24 h (SRS §11.4). */
export const DEFAULT_WINDOW_MS = 24 * 60 * 60 * 1000;
/** Hard cap on tracked operations (bounded memory, SEC-CODE-07). */
export const MAX_ENTRIES = 10_000;
const MAX_SCOPE_LENGTH = 128;
const MAX_KEY_LENGTH = 128;
const MAX_HASH_LENGTH = 128;
const MAX_RESPONSE_LENGTH = 1_048_576;

/** Outcome of {@link IdempotencyStore.begin}. */
export type BeginOutcome =
  | { readonly kind: "started" }
  | { readonly kind: "in_progress" }
  | { readonly kind: "replay"; readonly response: string }
  | { readonly kind: "conflict" };

interface Entry {
  readonly requestHash: string;
  /** Null while the operation is in flight. */
  response: string | null;
  readonly expiresAt: number;
}

function fail(): InputError {
  return new InputError();
}

/** Printable, non-empty ASCII text within `max` chars (no NUL/control chars). */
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

function checkTime(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    throw fail();
  }
  return value;
}

function checkResponse(value: unknown): string {
  if (typeof value !== "string" || value.length > MAX_RESPONSE_LENGTH) {
    throw fail();
  }
  return value;
}

/** NUL-joined id: scope/key reject control chars, so this cannot be forged. */
function entryId(scope: string, key: string): string {
  return `${scope}\u0000${key}`;
}

export class IdempotencyStore {
  private readonly entries = new Map<string, Entry>();
  private readonly windowMs: number;
  private readonly maxEntries: number;

  constructor(windowMs: number = DEFAULT_WINDOW_MS, maxEntries: number = MAX_ENTRIES) {
    if (!Number.isInteger(windowMs) || windowMs <= 0) {
      throw fail();
    }
    if (!Number.isInteger(maxEntries) || maxEntries <= 0 || maxEntries > MAX_ENTRIES) {
      throw fail();
    }
    this.windowMs = windowMs;
    this.maxEntries = maxEntries;
  }

  /**
   * Claim a key. `started` means run the operation; `replay`/`in_progress`/
   * `conflict` mean do NOT re-run it. On `started`, the caller must call
   * {@link complete} once the response exists.
   */
  begin(scope: unknown, key: unknown, requestHash: unknown, now: unknown): BeginOutcome {
    const id = entryId(checkText(scope, MAX_SCOPE_LENGTH), checkText(key, MAX_KEY_LENGTH));
    const hash = checkText(requestHash, MAX_HASH_LENGTH);
    const at = checkTime(now);
    const existing = this.entries.get(id);
    if (existing !== undefined && existing.expiresAt > at) {
      if (existing.requestHash !== hash) {
        return { kind: "conflict" };
      }
      if (existing.response === null) {
        return { kind: "in_progress" };
      }
      return { kind: "replay", response: existing.response };
    }
    this.prune(at);
    if (!this.entries.has(id)) {
      this.ensureCapacity();
    }
    this.entries.set(id, {
      requestHash: hash,
      response: null,
      expiresAt: at + this.windowMs,
    });
    return { kind: "started" };
  }

  /**
   * Store the response for a claimed key so later replays return it. Returns
   * false (no-op) when the key is unknown or already expired — the caller
   * must handle that as a lost claim, never as success.
   */
  complete(scope: unknown, key: unknown, response: unknown, now: unknown): boolean {
    const id = entryId(checkText(scope, MAX_SCOPE_LENGTH), checkText(key, MAX_KEY_LENGTH));
    const stored = checkResponse(response);
    const at = checkTime(now);
    const existing = this.entries.get(id);
    if (existing === undefined || existing.expiresAt <= at) {
      return false;
    }
    existing.response = stored;
    return true;
  }

  /**
   * Release an in-flight claim because the operation FAILED, so a retry with
   * the same key runs again instead of being refused as `in_progress`. Returns
   * false and does nothing when the key is unknown, already expired, or already
   * completed (a completed key is never un-done — replay stays authoritative).
   */
  abort(scope: unknown, key: unknown, now: unknown): boolean {
    const id = entryId(checkText(scope, MAX_SCOPE_LENGTH), checkText(key, MAX_KEY_LENGTH));
    const at = checkTime(now);
    const existing = this.entries.get(id);
    if (existing === undefined || existing.expiresAt <= at || existing.response !== null) {
      return false;
    }
    this.entries.delete(id);
    return true;
  }

  private prune(at: number): void {
    for (const [id, entry] of this.entries) {
      if (entry.expiresAt <= at) {
        this.entries.delete(id);
      }
    }
  }

  private ensureCapacity(): void {
    while (this.entries.size >= this.maxEntries) {
      const oldest = this.entries.keys().next().value;
      if (oldest === undefined) {
        return;
      }
      this.entries.delete(oldest);
    }
  }
}
