/**
 * Keyset pagination helpers — ARCHITECTURE.md §9, SRS §11.4.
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
