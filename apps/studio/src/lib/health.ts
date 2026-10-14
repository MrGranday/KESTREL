/**
 * Control-plane health probe — talks to `GET /health` only (public, no auth).
 *
 * Trust: the response body is UNTRUSTED until narrowed here. The base URL is
 * build config, validated once (https, except loopback for local dev).
 * Bounded (8 s timeout); never throws raw server text — always Error with a
 * fixed client-safe message.
 */

const DEFAULT_TIMEOUT_MS = 8000;

export interface HealthStatus {
  readonly ok: boolean;
  readonly requestId: string;
}

function isLoopback(hostname: string): boolean {
  return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "::1";
}

/** Validate the configured API base URL once at startup (fail fast). */
export function parseBaseUrl(value: unknown): URL {
  if (typeof value !== "string" || value.length === 0) {
    throw new Error("API base URL must be a non-empty string.");
  }
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error("API base URL must be a valid absolute URL.");
  }
  if (url.username !== "" || url.password !== "") {
    throw new Error("API base URL must not contain credentials.");
  }
  if (url.protocol === "http:" && !isLoopback(url.hostname)) {
    throw new Error("API base URL must use https except for loopback hosts.");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error("API base URL must use https except for loopback hosts.");
  }
  return url;
}

/** Fetch health. Returns ok:false (never throws server text) on any failure. */
export async function fetchHealth(
  base: URL,
  timeoutMs: number = DEFAULT_TIMEOUT_MS,
): Promise<HealthStatus> {
  const fallback: HealthStatus = { ok: false, requestId: "req_none" };
  if (!Number.isInteger(timeoutMs) || timeoutMs <= 0 || timeoutMs > 60_000) {
    return fallback;
  }
  let response: Response;
  try {
    response = await fetch(new URL("/health", base), {
      headers: { accept: "application/json" },
      signal: AbortSignal.timeout(timeoutMs),
      redirect: "error",
    });
  } catch {
    return fallback;
  }
  if (!response.ok) {
    return { ok: false, requestId: response.headers.get("x-request-id") ?? "req_none" };
  }
  let parsed: unknown;
  try {
    parsed = (await response.json()) as unknown;
  } catch {
    return fallback;
  }
  if (typeof parsed !== "object" || parsed === null) {
    return fallback;
  }
  const record = parsed as Record<string, unknown>;
  if (record["status"] !== "ok" || typeof record["request_id"] !== "string") {
    return fallback;
  }
  return { ok: true, requestId: record["request_id"] };
}
