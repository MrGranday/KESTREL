/**
 * Idempotency primitives — SRS §11.4 / FR-PL-003.
 *
 * Pure, side-effect-free bounds, validators and small helpers shared by BOTH
 * idempotency stores (`idempotency.ts` in-memory, `pg-idempotency.ts`
 * Postgres) so their validation semantics cannot drift. Validation lives here
 * (no I/O, injected time), matching the "pure core / imperative shell" split
 * used across the control plane.
 *
 * Invalid arguments throw {@link InputError} (client-safe,
 * `control.bad_request`).
 */

import { InputError } from "./errors.ts";

/** Default replay window: 24 h (SRS §11.4). */
export const DEFAULT_WINDOW_MS = 24 * 60 * 60 * 1000;
/** Hard cap on tracked operations in the in-memory store (SEC-CODE-07). */
export const MAX_ENTRIES = 10_000;
export const MAX_SCOPE_LENGTH = 128;
export const MAX_KEY_LENGTH = 128;
export const MAX_HASH_LENGTH = 128;
export const MAX_RESPONSE_LENGTH = 1_048_576;

/** Outcome of `IdempotencyStore.begin`. */
export type BeginOutcome =
  | { readonly kind: "started" }
  | { readonly kind: "in_progress" }
  | { readonly kind: "replay"; readonly response: string }
  | { readonly kind: "conflict" };

export function fail(): InputError {
  return new InputError();
}

/** Printable, non-empty ASCII text within `max` chars (no NUL/control chars). */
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

export function checkTime(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    throw fail();
  }
  return value;
}

export function checkResponse(value: unknown): string {
  if (typeof value !== "string" || value.length > MAX_RESPONSE_LENGTH) {
    throw fail();
  }
  return value;
}

/** A positive integer replay window in milliseconds. */
export function checkWindow(windowMs: unknown): number {
  if (typeof windowMs !== "number" || !Number.isInteger(windowMs) || windowMs <= 0) {
    throw fail();
  }
  return windowMs;
}

/** A positive integer entry cap, not above {@link MAX_ENTRIES}. */
export function checkMaxEntries(maxEntries: unknown): number {
  if (
    typeof maxEntries !== "number" ||
    !Number.isInteger(maxEntries) ||
    maxEntries <= 0 ||
    maxEntries > MAX_ENTRIES
  ) {
    throw fail();
  }
  return maxEntries;
}

/** NUL-joined id: scope/key reject control chars, so this cannot be forged. */
export function entryId(scope: string, key: string): string {
  return `${scope}\u0000${key}`;
}
