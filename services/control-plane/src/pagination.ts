/**
 * Keyset pagination helpers — docs/architecture/ARCHITECTURE.md §9, SRS §11.4.
 *
 * Cursors are opaque to callers: base64url(JSON array of sort values).
 * Page sizes are clamped per call (default cap mirrors `max_rows: 1000` in
 * `crates/common` RequestLimits; endpoints may pass a lower documented max).
 * Everything bounded; malformed cursors fail closed (SEC-CODE-07).
 */

import { InputError } from "./errors.ts";

export const DEFAULT_PAGE_SIZE = 50;
export const MAX_PAGE_SIZE = 1000;
const MAX_CURSOR_LENGTH = 4096;
const MAX_CURSOR_VALUES = 100;

function fail(): InputError {
  return new InputError();
}

/**
 * Encode sort values into an opaque cursor. Values must be JSON-serializable;
 * output is capped at 4 KiB.
 */
export function encodeCursor(values: readonly unknown[]): string {
  if (!Array.isArray(values) || values.length > MAX_CURSOR_VALUES) {
    throw fail();
  }
  let json: string;
  try {
    json = JSON.stringify(values);
  } catch {
    throw fail();
  }
  const cursor = Buffer.from(json, "utf8").toString("base64url");
  if (cursor.length > MAX_CURSOR_LENGTH) {
    throw fail();
  }
  return cursor;
}

/** Decode an untrusted cursor back to sort values; throws on anything else. */
export function decodeCursor(value: unknown): unknown[] {
  if (typeof value !== "string" || value.length === 0 || value.length > MAX_CURSOR_LENGTH) {
    throw fail();
  }
  let json: string;
  try {
    json = Buffer.from(value, "base64url").toString("utf8");
  } catch {
    throw fail();
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(json) as unknown;
  } catch {
    throw fail();
  }
  if (!Array.isArray(parsed)) {
    throw fail();
  }
  return parsed;
}

/** Clamp an untrusted page size to 1..max (default max 1000). */
export function clampPageSize(value: unknown, max: number = MAX_PAGE_SIZE): number {
  if (!Number.isInteger(max) || max <= 0 || max > MAX_PAGE_SIZE) {
    throw fail();
  }
  if (!Number.isInteger(value) || (value as number) <= 0 || (value as number) > max) {
    throw fail();
  }
  return value as number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

// A plain boolean predicate (NOT a type guard): validating `rows` through this
// keeps the generic `T` intact instead of narrowing it to `any[]`.
function isArrayValue(value: unknown): boolean {
  return Array.isArray(value);
}

/** A page request derived from untrusted query params. */
export interface PageRequest {
  readonly limit: number;
  /** Decoded seek values, or `null` for the first page. */
  readonly after: readonly unknown[] | null;
}

/**
 * Parse untrusted `limit`/`cursor` query params into a bounded {@link PageRequest}.
 * A missing `limit` uses `defaultSize`; a present one is clamped/fail-closed via
 * {@link clampPageSize}. A missing `cursor` means the first page; a present one
 * is decoded via {@link decodeCursor}, so a malformed cursor fails closed.
 */
export function parsePageParams(
  query: unknown,
  max: number = MAX_PAGE_SIZE,
  defaultSize: number = DEFAULT_PAGE_SIZE,
): PageRequest {
  if (!Number.isInteger(defaultSize) || defaultSize <= 0 || defaultSize > MAX_PAGE_SIZE) {
    throw fail();
  }
  if (query !== undefined && !isRecord(query)) {
    throw fail();
  }
  const params: Record<string, unknown> = query ?? {};
  const limit =
    params.limit === undefined ? clampPageSize(defaultSize, max) : clampPageSize(params.limit, max);
  const after = params.cursor === undefined ? null : decodeCursor(params.cursor);
  return { limit, after };
}

/** A bounded page of rows plus the opaque cursor for the next page, if any. */
export interface BuiltPage<T> {
  readonly items: T[];
  readonly nextCursor: string | null;
}

/**
 * Build a page from rows fetched with a `limit + 1` over-fetch: return at most
 * `limit` items and, when the extra row is present, an opaque cursor encoding
 * the seek key of the last RETURNED item (via `keyOf`). `keyOf` must produce a
 * bounded, JSON-serializable value; an `undefined` key fails closed.
 */
export function buildPage<T>(
  rows: readonly T[],
  limit: unknown,
  keyOf: (row: T) => unknown,
): BuiltPage<T> {
  const size = clampPageSize(limit);
  if (!isArrayValue(rows) || typeof keyOf !== "function") {
    throw fail();
  }
  if (rows.length <= size) {
    return { items: [...rows], nextCursor: null };
  }
  const items = rows.slice(0, size);
  const key = keyOf(items[items.length - 1] as T);
  if (key === undefined) {
    throw fail();
  }
  return { items, nextCursor: encodeCursor([key]) };
}
