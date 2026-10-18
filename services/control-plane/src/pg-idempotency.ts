/**
 * Postgres-backed idempotency store — SRS §11.4 (durable `Idempotency-Key`
 * replay, 24 h window). Implements the async {@link IdempotencyStore} contract
 * over the `idempotency_keys` table (migration `0006`).
 *
 * It reuses the SAME validation primitives as `InMemoryIdempotencyStore`
 * (`idempotency-records.ts`) so the two cannot drift. `begin` runs in a
 * transaction serialised per `(scope, key)` with a transaction-scoped advisory
 * lock, so concurrent first-use claims deterministically produce exactly one
 * `started` and the rest `in_progress`/`replay`.
 *
 * Deliberate, documented difference from the in-memory store: there is no hard
 * entry cap (`MAX_ENTRIES`); the table is bounded by expiry instead — every
 * `started` prunes rows whose window has passed (indexed on `expires_at`).
 */

import type { Pool, PoolClient } from "pg";
import {
  DEFAULT_WINDOW_MS,
  MAX_HASH_LENGTH,
  MAX_KEY_LENGTH,
  MAX_SCOPE_LENGTH,
  checkResponse,
  checkText,
  checkTime,
  checkWindow,
  fail,
  type BeginOutcome,
} from "./idempotency-records.ts";
import type { IdempotencyStore } from "./idempotency.ts";

export interface PgIdempotencyStoreOptions {
  /** Connection pool over the control database (migrations already applied). */
  readonly pool: Pool;
  /** Replay window in ms (default 24 h, SRS §11.4). */
  readonly windowMs?: number;
}

interface IdempotencyRow {
  request_hash: string;
  response: string | null;
  expires_at: Date;
}

export class PgIdempotencyStore implements IdempotencyStore {
  private readonly pool: Pool;
  private readonly windowMs: number;

  constructor(options: PgIdempotencyStoreOptions) {
    if (typeof options !== "object" || options === null || options.pool === undefined) {
      throw fail();
    }
    this.pool = options.pool;
    this.windowMs = checkWindow(options.windowMs ?? DEFAULT_WINDOW_MS);
  }

  private async tx<T>(run: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const result = await run(client);
      await client.query("COMMIT");
      return result;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  async begin(
    scope: unknown,
    key: unknown,
    requestHash: unknown,
    now: unknown,
  ): Promise<BeginOutcome> {
    const s = checkText(scope, MAX_SCOPE_LENGTH);
    const k = checkText(key, MAX_KEY_LENGTH);
    const hash = checkText(requestHash, MAX_HASH_LENGTH);
    const at = checkTime(now);
    const expiresAt = new Date(at + this.windowMs);
    return this.tx(async (client) => {
      // Serialise every claim for this (scope, key) for the transaction. The
      // lock id is NUL-free (Postgres text cannot hold 0x00); prefixing the
      // scope length keeps the mapping injective.
      await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1::text, 0::bigint))", [
        `${s.length}:${s}:${k}`,
      ]);
      const found = await client.query<IdempotencyRow>(
        `SELECT request_hash, response, expires_at FROM idempotency_keys
         WHERE scope = $1 AND key = $2`,
        [s, k],
      );
      const row = found.rows[0];
      if (row !== undefined && row.expires_at.getTime() > at) {
        if (row.request_hash !== hash) {
          return { kind: "conflict" } satisfies BeginOutcome;
        }
        if (row.response === null) {
          return { kind: "in_progress" } satisfies BeginOutcome;
        }
        return { kind: "replay", response: row.response } satisfies BeginOutcome;
      }
      // Fresh key or an expired window: take it over and prune dead rows.
      await client.query(
        `INSERT INTO idempotency_keys (scope, key, request_hash, response, expires_at)
         VALUES ($1, $2, $3, NULL, $4)
         ON CONFLICT (scope, key) DO UPDATE
           SET request_hash = EXCLUDED.request_hash,
               response = NULL,
               expires_at = EXCLUDED.expires_at`,
        [s, k, hash, expiresAt],
      );
      await client.query("DELETE FROM idempotency_keys WHERE expires_at <= $1", [new Date(at)]);
      return { kind: "started" } satisfies BeginOutcome;
    });
  }

  async complete(scope: unknown, key: unknown, response: unknown, now: unknown): Promise<boolean> {
    const s = checkText(scope, MAX_SCOPE_LENGTH);
    const k = checkText(key, MAX_KEY_LENGTH);
    const stored = checkResponse(response);
    const at = checkTime(now);
    const res = await this.pool.query(
      `UPDATE idempotency_keys SET response = $3
       WHERE scope = $1 AND key = $2 AND expires_at > $4`,
      [s, k, stored, new Date(at)],
    );
    return res.rowCount === 1;
  }

  async abort(scope: unknown, key: unknown, now: unknown): Promise<boolean> {
    const s = checkText(scope, MAX_SCOPE_LENGTH);
    const k = checkText(key, MAX_KEY_LENGTH);
    const at = checkTime(now);
    const res = await this.pool.query(
      `DELETE FROM idempotency_keys
       WHERE scope = $1 AND key = $2 AND expires_at > $3 AND response IS NULL`,
      [s, k, new Date(at)],
    );
    return res.rowCount === 1;
  }
}
