/**
 * Shared HTTP transport plumbing for Kestrel SDK clients.
 *
 * Extracted so the project-API client ({@link ../client.ts}) and the
 * control-plane admin client ({@link ../control/client.ts}) validate inputs the
 * same way: absolute same-origin paths only, bounded query strings, a hard
 * response-body cap, and a single bounded timeout (SEC-CODE-07). Behaviour is
 * unchanged from the original project client; this module is that logic, shared.
 */

import { KestrelSdkError } from "./errors.ts";

/** Bounds mirror `crates/common` RequestLimits (SEC-CODE-07). */
export const DEFAULT_TIMEOUT_MS = 8000;
export const MAX_TIMEOUT_MS = 60000;
export const DEFAULT_MAX_BODY_BYTES = 1_048_576; // 1 MiB
export const MAX_BODY_CAP_BYTES = 25 * 1024 * 1024; // 25 MiB
export const MAX_QUERY_PARAMS = 50;
export const MAX_QUERY_ENTRY_LENGTH = 1024;
const REQUEST_ID_RANDOM_CHARS = 26;

export const HTTP_METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE"] as const;
export type HttpMethod = (typeof HTTP_METHODS)[number];

/** A `client.invalid_config` error (safe message only). */
export function invalidConfig(message: string): KestrelSdkError {
  return new KestrelSdkError({
    code: "client.invalid_config",
    message,
    requestId: "req_none",
    retryable: false,
  });
}

export function isLoopback(hostname: string): boolean {
  return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "::1";
}

/** Validate a base URL: absolute, credential-free, `https:` (loopback may be http). */
export function resolveBaseUrl(raw: unknown): URL {
  if (typeof raw !== "string" || raw.length === 0) {
    throw invalidConfig("baseUrl must be a non-empty string.");
  }
  let baseUrl: URL;
  try {
    baseUrl = new URL(raw);
  } catch {
    throw invalidConfig("baseUrl must be a valid absolute URL.");
  }
  if (baseUrl.username !== "" || baseUrl.password !== "") {
    throw invalidConfig("baseUrl must not contain credentials.");
  }
  if (baseUrl.protocol === "http:") {
    if (!isLoopback(baseUrl.hostname)) {
      throw invalidConfig("baseUrl must use https except for loopback hosts.");
    }
  } else if (baseUrl.protocol !== "https:") {
    throw invalidConfig("baseUrl must use https except for loopback hosts.");
  }
  return baseUrl;
}

/** Resolve an optional timeout within `1..60000` ms. */
export function resolveTimeoutMs(value: number | undefined): number {
  const timeoutMs = value ?? DEFAULT_TIMEOUT_MS;
  if (!Number.isInteger(timeoutMs) || timeoutMs <= 0 || timeoutMs > MAX_TIMEOUT_MS) {
    throw invalidConfig("timeoutMs must be an integer in 1..60000.");
  }
  return timeoutMs;
}

/** Resolve an optional response-body cap within `1..25MiB`. */
export function resolveMaxBodyBytes(value: number | undefined): number {
  const maxBodyBytes = value ?? DEFAULT_MAX_BODY_BYTES;
  if (!Number.isInteger(maxBodyBytes) || maxBodyBytes <= 0 || maxBodyBytes > MAX_BODY_CAP_BYTES) {
    throw invalidConfig("maxBodyBytes must be an integer in 1..25MiB.");
  }
  return maxBodyBytes;
}

/** Build a same-origin URL from an absolute path and a bounded query map. */
export function buildUrl(
  base: URL,
  path: string,
  query: Readonly<Record<string, string>> | undefined,
): URL {
  if (typeof path !== "string" || !path.startsWith("/") || path.includes("\\")) {
    throw invalidConfig("path must be an absolute path starting with '/'.");
  }
  // Check dot-segments on the RAW path: URL parsing normalizes them away.
  if (path.split("/").includes("..")) {
    throw invalidConfig("path must not contain '..' segments.");
  }
  let url: URL;
  try {
    url = new URL(path, base);
  } catch {
    throw invalidConfig("path must be a valid URL path.");
  }
  // Fail closed: an absolute-URL path must not escape the configured origin.
  if (url.origin !== base.origin) {
    throw invalidConfig("path must not change the request origin.");
  }
  if (query !== undefined) {
    const entries = Object.entries(query);
    if (entries.length > MAX_QUERY_PARAMS) {
      throw invalidConfig("query must have at most 50 parameters.");
    }
    for (const [key, value] of entries) {
      if (
        typeof key !== "string" ||
        typeof value !== "string" ||
        key.length === 0 ||
        key.length > MAX_QUERY_ENTRY_LENGTH ||
        value.length > MAX_QUERY_ENTRY_LENGTH
      ) {
        throw invalidConfig("query keys and values must be bounded strings.");
      }
      url.searchParams.append(key, value);
    }
  }
  return url;
}

/** Read a response body with a hard byte cap (SEC-CODE-07). */
export async function readCappedBody(response: Response, maxBytes: number): Promise<string> {
  const declared = response.headers.get("content-length");
  if (declared !== null) {
    const length = Number(declared);
    if (Number.isInteger(length) && length > maxBytes) {
      throw new KestrelSdkError({
        code: "client.bad_response",
        message: "Response body exceeds the configured limit.",
        requestId: "req_none",
        retryable: false,
      });
    }
  }
  if (response.body === null) return "";
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value !== undefined) {
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        throw new KestrelSdkError({
          code: "client.bad_response",
          message: "Response body exceeds the configured limit.",
          requestId: "req_none",
          retryable: false,
        });
      }
      chunks.push(value);
    }
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(merged);
}

/** Generate a `req_` + 26-hex request ID (uniqueness only, not a secret). */
export function newRequestId(): string {
  const bytes = new Uint8Array(13);
  crypto.getRandomValues(bytes);
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return `req_${hex.slice(0, REQUEST_ID_RANDOM_CHARS)}`;
}

/** Generate an `idem_` + 26-hex idempotency key (uniqueness only, not a secret). */
export function newIdempotencyKey(): string {
  const bytes = new Uint8Array(13);
  crypto.getRandomValues(bytes);
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return `idem_${hex.slice(0, REQUEST_ID_RANDOM_CHARS)}`;
}
