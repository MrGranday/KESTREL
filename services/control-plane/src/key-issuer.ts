/**
 * Idempotent API-key issuance — FR-API-011 (rotation wizard) + SRS §11.4
 * (`Idempotency-Key` on POST/PATCH, 24 h replay window).
 *
 * Composes the pure {@link ControlStore} key registry with the pure
 * {@link IdempotencyStore}: creating a key with the same key/hash twice yields
 * the SAME key (no second key, no duplicate audit), a reused key with a
 * different request hash is a conflict, and an in-flight key is refused. If
 * creation FAILS the in-flight claim is released (`abort`) so a corrected retry
 * re-runs instead of sticking as `in_progress`.
 *
 * Scope is per project (`keys.create:<projectId>`) so idempotency keys never
 * leak across projects. The stored response is the created key's `id` (a
 * bounded string), resolved back through the registry on replay (fail closed).
 *
 * Issuance mints fresh opaque material (FR-API-013) and persists only its
 * SHA-256 hash: the raw token is returned once via `keyMaterial` and is `null`
 * on replay, because it is never stored. No HTTP mapping here — the routes
 * layer owns status codes and headers.
 */

import { InputError } from "./errors.ts";
import type { IdempotencyStore } from "./idempotency.ts";
import { generateApiKey, hashApiKey } from "./key-material.ts";
import { ApiKeyError } from "./keys.ts";
import type { KeyRecord } from "./key-lifecycle.ts";
import type { ControlStore } from "./store.ts";

export interface IssuedKey {
  readonly key: KeyRecord;
  /**
   * The one-time raw token (FR-API-013): present only on the first issue,
   * `null` on an idempotent replay because raw material is never persisted.
   */
  readonly keyMaterial: string | null;
  /** True when returned from the idempotency cache (no side effects run). */
  readonly replayed: boolean;
}

const SCOPE_PREFIX = "keys.create:";

function fail(): InputError {
  return new InputError();
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

export class KeyIssuer {
  private readonly store: ControlStore;
  private readonly idempotency: IdempotencyStore;

  constructor(store: ControlStore, idempotency: IdempotencyStore) {
    this.store = store;
    this.idempotency = idempotency;
  }

  /**
   * Create an API key exactly once per `(project, key)`. `input` is untrusted
   * and validated by the store. Throws {@link InputError} on conflict,
   * in-flight, or invalid input — never a partial success.
   */
  async issue(
    input: unknown,
    key: unknown,
    requestHash: unknown,
    now: unknown,
  ): Promise<IssuedKey> {
    if (!isRecord(input) || typeof input.projectId !== "string") {
      throw fail();
    }
    const scope = `${SCOPE_PREFIX}${input.projectId}`;
    const outcome = await this.idempotency.begin(scope, key, requestHash, now);
    if (outcome.kind === "conflict" || outcome.kind === "in_progress") {
      throw fail();
    }
    if (outcome.kind === "replay") {
      const replayed = await this.store.getKey(outcome.response);
      if (replayed === undefined) {
        throw fail();
      }
      return { key: replayed, keyMaterial: null, replayed: true };
    }
    let keyMaterial: string;
    try {
      keyMaterial = generateApiKey(input.kind);
    } catch (error) {
      await this.idempotency.abort(scope, key, now);
      throw error instanceof ApiKeyError ? fail() : error;
    }
    let created: KeyRecord;
    try {
      created = await this.store.createKey({ ...input, keyHash: hashApiKey(keyMaterial) }, now);
    } catch (error) {
      await this.idempotency.abort(scope, key, now);
      throw error;
    }
    if (!(await this.idempotency.complete(scope, key, created.id, now))) {
      throw fail();
    }
    return { key: created, keyMaterial, replayed: false };
  }
}
