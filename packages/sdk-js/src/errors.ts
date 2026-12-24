/**
 * Typed client-side errors — SRS §11.4, docs/standards/CODING_STANDARDS.md §6.
 *
 * Wire shape: `{ "error": { "code", "message", "request_id", "retryable" } }`
 * where `code` is `domain.reason` and registered in
 * `packages/schemas/errors.json`.
 *
 * Trust level: server response bodies are UNTRUSTED until parsed here with
 * `parseErrorBody()`. Unknown/malformed shapes fail closed to a
 * `client.bad_response` error — never a silent default, never a throw of
 * raw server text.
 */

/** Error codes known to this SDK version (registry subset + client-local). */
export const KNOWN_ERROR_CODES = [
  "gateway.not_found",
  "gateway.invalid_key",
  "gateway.bad_request",
  "gateway.payload_too_large",
  "gateway.rate_limited",
  "auth.invalid_credentials",
  "policy.denied",
  "quota.cap_reached",
  "control.bad_request",
  "control.not_found",
  "control.conflict",
  "control.not_implemented",
  "internal.error",
  "client.invalid_config",
  "client.timeout",
  "client.network",
  "client.bad_response",
] as const;

export type KnownErrorCode = (typeof KNOWN_ERROR_CODES)[number];

/** Bounds for untrusted server strings (SEC-CODE-07: everything bounded). */
export const MAX_CODE_LENGTH = 128;
export const MAX_MESSAGE_LENGTH = 2048;
export const MAX_REQUEST_ID_LENGTH = 128;

/** Structured error: safe message only, never secrets or internals. */
export interface KestrelError {
  readonly code: string;
  readonly message: string;
  readonly requestId: string;
  readonly retryable: boolean;
}

function truncate(value: string, max: number): string {
  return value.length > max ? value.slice(0, max) : value;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Parse an untrusted decoded-JSON body into a {@link KestrelError}.
 * `fallbackRequestId` is the request ID this client generated (always known).
 */
export function parseErrorBody(value: unknown, fallbackRequestId: string): KestrelError {
  const fallback: KestrelError = {
    code: "client.bad_response",
    message: "Unexpected response from the server.",
    requestId: fallbackRequestId,
    retryable: false,
  };
  if (!isRecord(value)) return fallback;
  const envelope = value["error"];
  if (!isRecord(envelope)) return fallback;
  const { code, message, request_id: requestId, retryable } = envelope;
  if (typeof code !== "string" || code.length === 0 || code.length > MAX_CODE_LENGTH) {
    return fallback;
  }
  return {
    code,
    message:
      typeof message === "string" && message.length > 0
        ? truncate(message, MAX_MESSAGE_LENGTH)
        : "Request failed.",
    requestId:
      typeof requestId === "string" && requestId.length > 0
        ? truncate(requestId, MAX_REQUEST_ID_LENGTH)
        : fallbackRequestId,
    retryable: retryable === true,
  };
}

/** Error thrown by this SDK. `message` is always client-safe. */
export class KestrelSdkError extends Error {
  readonly code: string;
  readonly requestId: string;
  readonly retryable: boolean;

  constructor(error: KestrelError) {
    // Message carries only the safe server/client message + code.
    super(`${error.code}: ${error.message}`);
    this.name = "KestrelSdkError";
    this.code = error.code;
    this.requestId = error.requestId;
    this.retryable = error.retryable;
  }
}

/** Whether the caller may safely retry (same idempotency key where used). */
export function isRetryable(error: KestrelError): boolean {
  return error.retryable;
}
