/**
 * Structured control-plane errors — SRS §11.4, docs/standards/CODING_STANDARDS.md §6.
 *
 * Wire shape on every failure: `{ "error": { code, message, request_id,
 * retryable } }`. Messages are client-safe: no stack traces, SQL, hosts,
 * or secrets (SEC-CODE-08, SEC-LOG-01). Codes are `domain.reason`; the
 * control.* codes below will move to `packages/schemas/errors.json` when
 * the registry grows a control-plane section (tracked in README).
 */

export const REQUEST_ID_HEADER = "x-request-id";
export const IDEMPOTENCY_KEY_HEADER = "idempotency-key";

export type ControlErrorCode =
  | "control.bad_request"
  | "control.not_found"
  | "control.conflict"
  | "control.not_implemented"
  | "internal.error";

export interface ControlError {
  readonly code: ControlErrorCode;
  readonly message: string;
  readonly requestId: string;
  readonly retryable: boolean;
}

export function errorBody(error: ControlError): {
  error: { code: ControlErrorCode; message: string; request_id: string; retryable: boolean };
} {
  // Wire shape uses snake_case per SRS §11.4 (internal field is requestId).
  return {
    error: {
      code: error.code,
      message: error.message,
      request_id: error.requestId,
      retryable: error.retryable,
    },
  };
}

/** Request IDs this service accepts from callers (else it mints its own). */
const INCOMING_ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;

/** Generate a `req_` + 26-hex request ID (uniqueness only, not a secret). */
export function newRequestId(): string {
  const bytes = new Uint8Array(13);
  crypto.getRandomValues(bytes);
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return `req_${hex.slice(0, 26)}`;
}

/** Use the caller's ID only if it matches the allow-list; else mint one. */
export function resolveRequestId(incoming: unknown): string {
  if (typeof incoming === "string" && INCOMING_ID_PATTERN.test(incoming)) {
    return incoming;
  }
  return newRequestId();
}

/**
 * Thrown by pure validation helpers on any invalid input. Generic,
 * client-safe message; HTTP mapping happens at the route layer.
 */
export class InputError extends Error {
  readonly code = "control.bad_request" as const;

  constructor(message = "Invalid request.") {
    super(message);
    this.name = "InputError";
  }
}
