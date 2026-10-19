/**
 * Opaque project API-key material — SRS §19.2, FR-API-013/FR-PL-004.
 *
 * The classification/matrix/guard rules live in `keys.ts`; this module owns
 * the *material* half of FR-API-013:
 *
 * - Format: `<prefix><body>` where the prefix is the allow-listed
 *   `sb_publishable_` / `sb_secret_` and the body is exactly
 *   {@link KEY_MATERIAL_LENGTH} characters from `[0-9A-Za-z]`. Keys are short
 *   opaque strings, never JWTs.
 * - Generation uses a CSPRNG with rejection sampling (unbiased base62). The
 *   random source is injectable so tests are deterministic.
 * - At rest only the SHA-256 hash of the FULL token is stored
 *   ({@link hashApiKey}); raw material is never persisted and is shown once.
 *
 * `parseKeyMaterial` is STRICT (fixed length + alphabet) and validates a
 * well-formed ISSUED token; `keys.parseApiKey` stays lenient because the
 * gateway classifies then looks the hash up. The two are intentionally
 * different and tested against the same shared fixture
 * (`packages/schemas/api-keys.txt`), as is the Rust mirror
 * (`crates/common/src/keys.rs`).
 *
 * Fail closed: anything unexpected throws {@link ApiKeyError} with the
 * generic, key-free `control.bad_request` code.
 */

import { createHash, randomBytes } from "node:crypto";
import { ApiKeyError, PUBLISHABLE_PREFIX, SECRET_PREFIX } from "./keys.ts";
import type { ApiKeyKind } from "./keys.ts";

/** Body length of an issued key (chars after the prefix). */
export const KEY_MATERIAL_LENGTH = 32;
/** Body alphabet: base62, URL-safe without escapes, no separators. */
export const KEY_MATERIAL_ALPHABET =
  "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";

const MAX_TOKEN_LENGTH = 256;

const PREFIX_BY_KIND: Readonly<Record<ApiKeyKind, string>> = {
  publishable: PUBLISHABLE_PREFIX,
  secret: SECRET_PREFIX,
};

function badRequest(): ApiKeyError {
  return new ApiKeyError("control.bad_request", "Invalid request.");
}

/** The published prefix for a key kind. */
export function keyPrefix(kind: ApiKeyKind): string {
  return PREFIX_BY_KIND[kind];
}

function checkKind(value: unknown): ApiKeyKind {
  if (value !== "publishable" && value !== "secret") {
    throw badRequest();
  }
  return value;
}

function isBodyChar(ch: string): boolean {
  return KEY_MATERIAL_ALPHABET.includes(ch);
}

/**
 * Strict parse of a well-formed issued token: allow-listed prefix, exact body
 * length, body chars all in the base62 alphabet. Returns the kind only.
 */
export function parseKeyMaterial(value: unknown): ApiKeyKind {
  if (typeof value !== "string" || value.length === 0 || value.length > MAX_TOKEN_LENGTH) {
    throw badRequest();
  }
  let kind: ApiKeyKind;
  let body: string;
  if (value.startsWith(PUBLISHABLE_PREFIX)) {
    kind = "publishable";
    body = value.slice(PUBLISHABLE_PREFIX.length);
  } else if (value.startsWith(SECRET_PREFIX)) {
    kind = "secret";
    body = value.slice(SECRET_PREFIX.length);
  } else {
    throw badRequest();
  }
  if (body.length !== KEY_MATERIAL_LENGTH) {
    throw badRequest();
  }
  for (const ch of body) {
    if (!isBodyChar(ch)) {
      throw badRequest();
    }
  }
  return kind;
}

/** Assemble a token from an allow-listed kind and a well-formed body. */
export function formatApiKey(kind: unknown, body: unknown): string {
  const which = checkKind(kind);
  if (typeof body !== "string" || body.length !== KEY_MATERIAL_LENGTH) {
    throw badRequest();
  }
  for (const ch of body) {
    if (!isBodyChar(ch)) {
      throw badRequest();
    }
  }
  return `${PREFIX_BY_KIND[which]}${body}`;
}

type RandomBytes = (size: number) => Uint8Array;

function randomBody(length: number, rand: RandomBytes): string {
  // Rejection sampling keeps the base62 distribution unbiased: bytes in
  // [248, 255] are dropped (248 = 256 - 256 % 62).
  const limit = 256 - (256 % KEY_MATERIAL_ALPHABET.length);
  let out = "";
  while (out.length < length) {
    for (const byte of rand(length)) {
      if (byte < limit) {
        out += KEY_MATERIAL_ALPHABET.charAt(byte % KEY_MATERIAL_ALPHABET.length);
        if (out.length === length) {
          break;
        }
      }
    }
  }
  return out;
}

/**
 * Generate fresh key material of the given kind. ~190 bits of entropy
 * (32 base62 chars). The random source is injectable for deterministic tests.
 */
export function generateApiKey(kind: unknown, rand: RandomBytes = randomBytes): string {
  const which = checkKind(kind);
  return `${PREFIX_BY_KIND[which]}${randomBody(KEY_MATERIAL_LENGTH, rand)}`;
}

/**
 * SHA-256 hex of the full token (prefix included). This is the only key value
 * that is ever persisted; the raw token is shown once and never stored.
 */
export function hashApiKey(token: unknown): string {
  if (typeof token !== "string" || token.length === 0 || token.length > MAX_TOKEN_LENGTH) {
    throw badRequest();
  }
  return createHash("sha256").update(token, "utf8").digest("hex");
}
