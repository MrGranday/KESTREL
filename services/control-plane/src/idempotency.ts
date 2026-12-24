/**
 * Idempotency store — SRS §11.4 (`Idempotency-Key` header on POST/PATCH, 24 h
 * replay window), FR-PL-003 (lifecycle transitions idempotent).
 *
 * {@link IdempotencyStore} is the async contract the HTTP layer composes with
 * the control store; `InMemoryIdempotencyStore` is a deterministic stand-in
 * used by unit tests (injected time), and `PgIdempotencyStore`
 * (`pg-idempotency.ts`) is the durable Postgres implementation proven in CI.
 * Both share the pure primitives in `idempotency-records.ts`, so their
 * validation cannot drift.
 *
 * Rules (identical for both implementations):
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
 *
 * The in-memory map is bounded ([`MAX_ENTRIES`]): expired entries are pruned
 * first, then the oldest insertion is evicted (no unbounded growth from
 * hostile keys, SEC-CODE-07). The Postgres store is bounded by expiry instead
 * (it prunes expired rows; there is no hard entry cap) — a deliberate,
 * documented difference, like the control store's capacities.
 *
 * The methods are async because the durable implementation is I/O-bound;
 * callers must `await`. The in-memory implementation does no I/O, so its
 * methods run the pure logic synchronously and surface a synchronous
 * validation throw as a rejected promise (so callers can treat both
 * implementations uniformly via `await` / `assert.rejects`).
 *
 * NOTE (reviewed): the eslint-security "possible timing attack" warning on the
 * request-hash comparison is a false positive — the hash is not secret (it
 * identifies the request body, and a mismatch is a client error, not an auth
 * decision). The rule stays ON (docs/agent/AGENT.md §8).
 */

import {
  DEFAULT_WINDOW_MS,
  MAX_ENTRIES,
  MAX_HASH_LENGTH,
  MAX_KEY_LENGTH,
  MAX_SCOPE_LENGTH,
  checkMaxEntries,
  checkResponse,
  checkText,
  checkTime,
  checkWindow,
  entryId,
  type BeginOutcome,
} from "./idempotency-records.ts";

export { DEFAULT_WINDOW_MS, MAX_ENTRIES } from "./idempotency-records.ts";
export type { BeginOutcome } from "./idempotency-records.ts";

interface Entry {
  readonly requestHash: string;
  /** Null while the operation is in flight. */
  response: string | null;
  readonly expiresAt: number;
}

/**
 * Async idempotency contract. Both implementations validate identically and
 * fail closed on bad input; callers `await` every method.
 */
export interface IdempotencyStore {
  /**
   * Claim a key. `started` means run the operation; `replay`/`in_progress`/
   * `conflict` mean do NOT re-run it. On `started`, the caller must call
   * {@link complete} once the response exists.
   */
  begin(scope: unknown, key: unknown, requestHash: unknown, now: unknown): Promise<BeginOutcome>;
  /**
   * Store the response for a claimed key so later replays return it. Resolves
   * false (no-op) when the key is unknown or already expired — the caller must
   * handle that as a lost claim, never as success.
   */
  complete(scope: unknown, key: unknown, response: unknown, now: unknown): Promise<boolean>;
  /**
   * Release an in-flight claim because the operation FAILED, so a retry with
   * the same key runs again. Resolves false and does nothing when the key is
   * unknown, already expired, or already completed.
   */
  abort(scope: unknown, key: unknown, now: unknown): Promise<boolean>;
}

/** Run a synchronous body, surfacing a throw as a rejected promise. */
function runSync<T>(body: () => T): Promise<T> {
  try {
    return Promise.resolve(body());
  } catch (error) {
    return Promise.reject(error instanceof Error ? error : new Error(String(error)));
  }
}

export class InMemoryIdempotencyStore implements IdempotencyStore {
  private readonly entries = new Map<string, Entry>();
  private readonly windowMs: number;
  private readonly maxEntries: number;

  constructor(windowMs: number = DEFAULT_WINDOW_MS, maxEntries: number = MAX_ENTRIES) {
    this.windowMs = checkWindow(windowMs);
    this.maxEntries = checkMaxEntries(maxEntries);
  }

  begin(scope: unknown, key: unknown, requestHash: unknown, now: unknown): Promise<BeginOutcome> {
    return runSync(() => {
      const id = entryId(checkText(scope, MAX_SCOPE_LENGTH), checkText(key, MAX_KEY_LENGTH));
      const hash = checkText(requestHash, MAX_HASH_LENGTH);
      const at = checkTime(now);
      const existing = this.entries.get(id);
      if (existing !== undefined && existing.expiresAt > at) {
        if (existing.requestHash !== hash) {
          return { kind: "conflict" } satisfies BeginOutcome;
        }
        if (existing.response === null) {
          return { kind: "in_progress" } satisfies BeginOutcome;
        }
        return { kind: "replay", response: existing.response } satisfies BeginOutcome;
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
      return { kind: "started" } satisfies BeginOutcome;
    });
  }

  complete(scope: unknown, key: unknown, response: unknown, now: unknown): Promise<boolean> {
    return runSync(() => {
      const id = entryId(checkText(scope, MAX_SCOPE_LENGTH), checkText(key, MAX_KEY_LENGTH));
      const stored = checkResponse(response);
      const at = checkTime(now);
      const existing = this.entries.get(id);
      if (existing === undefined || existing.expiresAt <= at) {
        return false;
      }
      existing.response = stored;
      return true;
    });
  }

  abort(scope: unknown, key: unknown, now: unknown): Promise<boolean> {
    return runSync(() => {
      const id = entryId(checkText(scope, MAX_SCOPE_LENGTH), checkText(key, MAX_KEY_LENGTH));
      const at = checkTime(now);
      const existing = this.entries.get(id);
      if (existing === undefined || existing.expiresAt <= at || existing.response !== null) {
        return false;
      }
      this.entries.delete(id);
      return true;
    });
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
