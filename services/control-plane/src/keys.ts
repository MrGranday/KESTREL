/**
 * Opaque project API keys — SRS §19.2, FR-API-013/014.
 *
 * Pure classification only: prefix parsing, the key→role matrix, and a
 * browser-context heuristic. Enforcement lives in the gateway and services;
 * this module never sees tenant data and performs no I/O.
 *
 * Key handling rules encoded here:
 * - Keys are opaque, prefixed, non-JWT; they travel in the `apikey` header.
 * - publishable + no user → `anon`; publishable + user → `authenticated`;
 *   secret + no user → `service_role` (RLS bypass); secret + user token →
 *   `authenticated` (the user token's RLS wins — the subtle rule).
 * - Secret keys from browser-looking contexts are rejected as defence in
 *   depth ONLY (documented non-boundary; servers cannot reliably detect
 *   browsers). Never ship secret keys in browser bundles (FR-API-007).
 *
 * Fail-closed: anything unexpected throws. Returned values never contain
 * key material (kind/role only), so they are safe to log.
 */

export const PUBLISHABLE_PREFIX = "sb_publishable_";
export const SECRET_PREFIX = "sb_secret_";

/**
 * Header carrying a project API key (SRS §19.2: keys travel in the `apikey`
 * header, never as a Bearer token). Lowercase per HTTP field-name rules.
 */
export const API_KEY_HEADER = "apikey";

const MAX_KEY_LENGTH = 256;
const MAX_UA_LENGTH = 1024;

export type ApiKeyKind = "publishable" | "secret";

/** Allow-list of key kinds (single source of truth for the wire contract). */
export const API_KEY_KINDS: readonly ApiKeyKind[] = ["publishable", "secret"];
export type ProjectRole = "anon" | "authenticated" | "service_role";

export type KeyErrorCode = "control.bad_request" | "auth.invalid_credentials";

/** Thrown on any key problem. `message` is generic and key-free. */
export class ApiKeyError extends Error {
  readonly code: KeyErrorCode;

  constructor(code: KeyErrorCode, message: string) {
    super(message);
    this.name = "ApiKeyError";
    this.code = code;
  }
}

function malformed(): ApiKeyError {
  return new ApiKeyError("control.bad_request", "Invalid request.");
}

/**
 * Classify an untrusted key value by its allow-listed prefix.
 * Returns the kind only — never echoes the key.
 */
export function parseApiKey(value: unknown): ApiKeyKind {
  if (typeof value !== "string" || value.length === 0 || value.length > MAX_KEY_LENGTH) {
    throw malformed();
  }
  if (value.startsWith(PUBLISHABLE_PREFIX) && value.length > PUBLISHABLE_PREFIX.length) {
    return "publishable";
  }
  if (value.startsWith(SECRET_PREFIX) && value.length > SECRET_PREFIX.length) {
    return "secret";
  }
  throw malformed();
}

/**
 * Resolve the Postgres role for a request (FR-API-014 matrix).
 * `userTokenPresent` must be a real boolean (strict; fail closed).
 */
export function resolveRole(kind: ApiKeyKind, userTokenPresent: unknown): ProjectRole {
  if (typeof userTokenPresent !== "boolean") {
    throw malformed();
  }
  if (kind === "secret") {
    // RLS bypass ONLY when no user token is present; otherwise the user's RLS wins.
    return userTokenPresent ? "authenticated" : "service_role";
  }
  return userTokenPresent ? "authenticated" : "anon";
}

const BROWSER_UA_PATTERN = /mozilla|chrome|safari|firefox|edg\/|opr\/|brave/i;

/**
 * Heuristic browser detection for the secret-key guard. Non-string or
 * absurdly long values → false. NOT a security boundary (documented).
 */
export function looksLikeBrowser(userAgent: unknown): boolean {
  if (typeof userAgent !== "string" || userAgent.length === 0 || userAgent.length > MAX_UA_LENGTH) {
    return false;
  }
  return BROWSER_UA_PATTERN.test(userAgent);
}

/**
 * Reject secret keys arriving over browser-looking contexts (HTTP 401
 * semantics at the route layer). Publishable keys pass through.
 */
export function guardSecretKey(kind: ApiKeyKind, userAgent: unknown): void {
  if (kind === "secret" && looksLikeBrowser(userAgent)) {
    throw new ApiKeyError("auth.invalid_credentials", "Invalid credentials.");
  }
}
