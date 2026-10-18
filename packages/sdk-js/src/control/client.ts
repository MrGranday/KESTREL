/**
 * Control-plane admin client — P1-E05-T04 (control surface).
 *
 * Talks to the control-plane HTTP API (`services/control-plane/src/routes.ts`):
 * organisations, projects, API-key metadata, and the audit log. Reads are
 * keyset-paginated with opaque cursors; idempotent writes send a caller or
 * generated `Idempotency-Key` (SRS §11.4) and report replays via
 * {@link ControlResponse.replay}.
 *
 * Security notes (mirroring the project client):
 * - Employees-only surface: the base URL must be `https:` (loopback may be
 *   `http:` for local dev).
 * - No credentials are stored or logged; the control-plane's own auth (ADR-012
 *   IdP) is deliberately NOT sent yet because the API does not require it.
 * - Response bodies are parsed fail-closed; malformed success bodies throw
 *   `client.bad_response` rather than fabricating a value.
 */

import { KestrelSdkError, parseErrorBody } from "../errors.ts";
import {
  HTTP_METHODS,
  buildUrl,
  invalidConfig,
  newRequestId,
  readCappedBody,
  resolveBaseUrl,
  resolveMaxBodyBytes,
  resolveTimeoutMs,
} from "../transport.ts";
import type { HttpMethod } from "../transport.ts";
import { AuditResource, KeysResource, OrgsResource, ProjectsResource } from "./resources.ts";

export { newIdempotencyKey } from "../transport.ts";

/** Header names mandated by SRS §11.4 (control-plane). */
export const CONTROL_REQUEST_ID_HEADER = "x-request-id";
export const IDEMPOTENCY_KEY_HEADER = "idempotency-key";
export const REPLAY_HEADER = "idempotency-replay";

const MAX_IDEMPOTENCY_KEY_LENGTH = 128;

export interface ControlClientConfig {
  readonly baseUrl: string;
  readonly timeoutMs?: number | undefined;
  readonly maxBodyBytes?: number | undefined;
}

interface ResolvedControlConfig {
  readonly baseUrl: URL;
  readonly timeoutMs: number;
  readonly maxBodyBytes: number;
}

/** A parsed success body plus transport metadata. */
export interface ControlResponse<T> {
  readonly data: T;
  readonly requestId: string;
  /** True when the server replayed a stored idempotent response. */
  readonly replay: boolean;
}

/** The low-level request specification consumed by {@link ControlClient.request}. */
export interface ControlRequestSpec<T> {
  readonly method: HttpMethod;
  readonly path: string;
  readonly query?: Readonly<Record<string, string>> | undefined;
  readonly body?: unknown;
  readonly idempotencyKey?: string | undefined;
  readonly signal?: AbortSignal | undefined;
  /** Fail-closed parser for the (untrusted) success body. */
  readonly parse: (value: unknown) => T;
}

function resolveConfig(config: ControlClientConfig): ResolvedControlConfig {
  return {
    baseUrl: resolveBaseUrl(config.baseUrl),
    timeoutMs: resolveTimeoutMs(config.timeoutMs),
    maxBodyBytes: resolveMaxBodyBytes(config.maxBodyBytes),
  };
}

function validateIdempotencyKey(value: string): string {
  if (value.length === 0 || value.length > MAX_IDEMPOTENCY_KEY_LENGTH) {
    throw invalidConfig(`idempotencyKey must be 1..${MAX_IDEMPOTENCY_KEY_LENGTH} characters.`);
  }
  return value;
}

export class ControlClient {
  private readonly config: ResolvedControlConfig;

  /** Organisation resource. */
  readonly orgs: OrgsResource;
  /** Project resource. */
  readonly projects: ProjectsResource;
  /** API-key resource (metadata only; never key material). */
  readonly keys: KeysResource;
  /** Audit-log resource. */
  readonly audit: AuditResource;

  private constructor(config: ResolvedControlConfig) {
    this.config = config;
    this.orgs = new OrgsResource(this);
    this.projects = new ProjectsResource(this);
    this.keys = new KeysResource(this);
    this.audit = new AuditResource(this);
  }

  /** Create a client. Throws `client.invalid_config` on any invalid input. */
  static create(config: ControlClientConfig): ControlClient {
    return new ControlClient(resolveConfig(config));
  }

  /** Perform a control-plane request. Never places secrets in URLs or errors. */
  async request<T>(spec: ControlRequestSpec<T>): Promise<ControlResponse<T>> {
    const method: HttpMethod = spec.method;
    if (!HTTP_METHODS.includes(method)) {
      throw invalidConfig("method must be GET, POST, PUT, PATCH, or DELETE.");
    }
    const url = buildUrl(this.config.baseUrl, spec.path, spec.query);
    const requestId = newRequestId();
    const idempotencyKey =
      spec.idempotencyKey === undefined ? undefined : validateIdempotencyKey(spec.idempotencyKey);

    let payload: string | undefined;
    if (spec.body !== undefined) {
      try {
        payload = JSON.stringify(spec.body);
      } catch {
        throw invalidConfig("body must be JSON-serializable.");
      }
      if (new TextEncoder().encode(payload).byteLength > this.config.maxBodyBytes) {
        throw invalidConfig("body exceeds the configured limit.");
      }
    }

    const timeout = AbortSignal.timeout(this.config.timeoutMs);
    const signal = spec.signal === undefined ? timeout : AbortSignal.any([spec.signal, timeout]);

    let response: Response;
    try {
      response = await fetch(url, {
        method,
        headers: {
          [CONTROL_REQUEST_ID_HEADER]: requestId,
          accept: "application/json",
          ...(payload !== undefined ? { "content-type": "application/json" } : {}),
          ...(idempotencyKey !== undefined ? { [IDEMPOTENCY_KEY_HEADER]: idempotencyKey } : {}),
        },
        body: payload ?? null,
        signal,
        redirect: "error",
      });
    } catch (error) {
      if (error instanceof DOMException && error.name === "TimeoutError") {
        throw new KestrelSdkError({
          code: "client.timeout",
          message: "Request timed out.",
          requestId,
          retryable: false,
        });
      }
      throw new KestrelSdkError({
        code: "client.network",
        message: "Network error reaching the server.",
        requestId,
        retryable: false,
      });
    }

    const text = await readCappedBody(response, this.config.maxBodyBytes).catch(
      (error: unknown) => {
        if (error instanceof KestrelSdkError) {
          return Promise.reject(
            new KestrelSdkError({
              code: error.code,
              message: error.message,
              requestId,
              retryable: false,
            }),
          );
        }
        throw error;
      },
    );

    let parsed: unknown = null;
    if (text.length > 0) {
      try {
        parsed = JSON.parse(text) as unknown;
      } catch {
        throw new KestrelSdkError({
          code: "client.bad_response",
          message: "Server returned malformed JSON.",
          requestId,
          retryable: false,
        });
      }
    }

    if (response.ok) {
      let data: T;
      try {
        data = spec.parse(parsed);
      } catch (error) {
        if (error instanceof KestrelSdkError) {
          throw new KestrelSdkError({
            code: error.code,
            message: error.message,
            requestId,
            retryable: false,
          });
        }
        throw error;
      }
      return { data, requestId, replay: response.headers.get(REPLAY_HEADER) === "true" };
    }
    throw new KestrelSdkError(parseErrorBody(parsed, requestId));
  }
}

/** Create a control-plane admin client. */
export function createControlClient(config: ControlClientConfig): ControlClient {
  return ControlClient.create(config);
}
