/**
 * Minimal project-API client — FR-DX-002 (partial), SRS §11.4, §19.2.
 *
 * Scope of this scaffold: config validation, `apikey` + `x-request-id`
 * headers, timeouts, bounded bodies, structured errors. Typed resource
 * methods (schema-validated responses) arrive with the full P1-E05-T04 once
 * the Data API contract (P1-E03-T02) exists — `request()` returns `unknown`
 * data until then, by design (never a fabricated type).
 *
 * Security notes:
 * - The API key travels ONLY in the `apikey` header, never in URLs, errors,
 *   or logs (SRS §19.2; SEC-LOG-01).
 * - `https:` is required except for loopback hosts (local dev, FR-DX-003).
 * - Secret keys (`sb_secret_…`) MUST never ship in browser bundles
 *   (SRS FR-API-007); the server rejects them on browser-looking requests
 *   as defence in depth. Prefer publishable keys client-side.
 * - No automatic retries in this scaffold; retry only with idempotency keys
 *   (docs/architecture/ARCHITECTURE.md §9) once mutating helpers exist.
 */

import { KestrelSdkError, parseErrorBody } from "./errors.ts";
import {
  BulkInsertBuilder,
  MutationBuilder,
  RpcBuilder,
  SelectBuilder,
  UpsertBuilder,
} from "./resources.ts";
import type { TableSchema, UpsertOptions } from "./resources.ts";
import {
  HTTP_METHODS,
  buildUrl,
  invalidConfig,
  newRequestId,
  readCappedBody,
  resolveBaseUrl,
  resolveMaxBodyBytes,
  resolveTimeoutMs,
} from "./transport.ts";
import type { HttpMethod } from "./transport.ts";

export {
  DEFAULT_MAX_BODY_BYTES,
  DEFAULT_TIMEOUT_MS,
  HTTP_METHODS,
  MAX_BODY_CAP_BYTES,
  MAX_TIMEOUT_MS,
  newRequestId,
} from "./transport.ts";
export type { HttpMethod } from "./transport.ts";

/** Header names mandated by SRS §19.2 / §11.4. */
export const API_KEY_HEADER = "apikey";
export const REQUEST_ID_HEADER = "x-request-id";

/** Key prefixes for opaque project keys (SRS FR-API-013). */
const PUBLISHABLE_PREFIX = "sb_publishable_";
const SECRET_PREFIX = "sb_secret_";

const MAX_API_KEY_LENGTH = 256;

export interface ClientConfig {
  readonly baseUrl: string;
  readonly apiKey: string;
  readonly timeoutMs?: number | undefined;
  readonly maxBodyBytes?: number | undefined;
}

interface ResolvedConfig {
  readonly baseUrl: URL;
  readonly apiKey: string;
  readonly timeoutMs: number;
  readonly maxBodyBytes: number;
}

export interface SdkResponse {
  readonly data: unknown;
  readonly requestId: string;
}

export interface RequestOptions {
  readonly method?: HttpMethod | undefined;
  readonly query?: Readonly<Record<string, string>> | undefined;
  readonly body?: unknown;
}

/** Whether the configured key is a privileged secret key (never browser-safe). */
export function isSecretKey(apiKey: string): boolean {
  return apiKey.startsWith(SECRET_PREFIX);
}

function resolveConfig(config: ClientConfig): ResolvedConfig {
  const baseUrl = resolveBaseUrl(config.baseUrl);
  if (
    typeof config.apiKey !== "string" ||
    config.apiKey.length === 0 ||
    config.apiKey.length > MAX_API_KEY_LENGTH
  ) {
    throw invalidConfig("apiKey must be a non-empty string.");
  }
  if (!config.apiKey.startsWith(PUBLISHABLE_PREFIX) && !config.apiKey.startsWith(SECRET_PREFIX)) {
    throw invalidConfig("apiKey must start with sb_publishable_ or sb_secret_.");
  }
  return {
    baseUrl,
    apiKey: config.apiKey,
    timeoutMs: resolveTimeoutMs(config.timeoutMs),
    maxBodyBytes: resolveMaxBodyBytes(config.maxBodyBytes),
  };
}

export class KestrelClient {
  private readonly config: ResolvedConfig;

  private constructor(config: ResolvedConfig) {
    this.config = config;
  }

  /** Create a client. Throws `client.invalid_config` on any invalid input. */
  static create(config: ClientConfig): KestrelClient {
    return new KestrelClient(resolveConfig(config));
  }

  /**
   * Start a typed SELECT against a declared table shape. Returns a
   * {@link SelectBuilder}; call `.build()` for a validated descriptor.
   * No `execute()` until the Data API HTTP contract lands (P1-E03-T02).
   */
  from<Row extends object>(schema: TableSchema<Row>): SelectBuilder<Row> {
    return new SelectBuilder(schema);
  }

  /**
   * Start a typed INSERT. `record` keys are the target columns (schema
   * members only); values stay opaque (bound server-side). Add optional
   * `.returning(...)` then call `.build()`.
   */
  insert<Row extends object>(schema: TableSchema<Row>, record: Partial<Row>): MutationBuilder<Row> {
    return new MutationBuilder("insert", schema, record);
  }

  /**
   * Start a typed bulk INSERT (multi-row `VALUES`). Every row must share the
   * same columns; add optional `.returning(...)` then call `.build()`.
   */
  bulkInsert<Row extends object>(
    schema: TableSchema<Row>,
    records: readonly Partial<Row>[],
  ): BulkInsertBuilder<Row> {
    return new BulkInsertBuilder(schema, records);
  }

  /**
   * Start a typed UPDATE. `record` keys are the `SET` columns; at least one
   * `.where(...)` is required before `.build()` (full-table updates refused).
   */
  update<Row extends object>(schema: TableSchema<Row>, record: Partial<Row>): MutationBuilder<Row> {
    return new MutationBuilder("update", schema, record);
  }

  /**
   * Start a typed DELETE. At least one `.where(...)` is required before
   * `.build()` (full-table deletes refused).
   */
  delete<Row extends object>(schema: TableSchema<Row>): MutationBuilder<Row> {
    return new MutationBuilder("delete", schema);
  }

  /**
   * Start a typed UPSERT (`INSERT ... ON CONFLICT`). `record` keys are the
   * insert columns; `options.on` is the conflict target and `options.action`
   * picks `DO NOTHING` or `DO UPDATE` (which needs `options.set`). Add
   * optional `.returning(...)` then call `.build()`.
   */
  upsert<Row extends object>(
    schema: TableSchema<Row>,
    record: Partial<Row>,
    options: UpsertOptions<Row>,
  ): UpsertBuilder<Row> {
    return new UpsertBuilder(schema, record, options);
  }

  /** Start a validated RPC call (`crates/data-api::plan_rpc` parity). */
  rpc(fnName: string, args: readonly unknown[] = []): RpcBuilder {
    return new RpcBuilder(fnName, args);
  }

  /** Perform a request. Never places the API key in the URL, errors, or logs. */
  async request(path: string, options: RequestOptions = {}): Promise<SdkResponse> {
    const method: HttpMethod = options.method ?? "GET";
    if (!HTTP_METHODS.includes(method)) {
      throw invalidConfig("method must be GET, POST, PUT, PATCH, or DELETE.");
    }
    const url = buildUrl(this.config.baseUrl, path, options.query);
    const requestId = newRequestId();

    let payload: string | undefined;
    if (options.body !== undefined) {
      try {
        payload = JSON.stringify(options.body);
      } catch {
        throw invalidConfig("body must be JSON-serializable.");
      }
      if (new TextEncoder().encode(payload).byteLength > this.config.maxBodyBytes) {
        throw invalidConfig("body exceeds the configured limit.");
      }
    }

    let response: Response;
    try {
      response = await fetch(url, {
        method,
        headers: {
          [API_KEY_HEADER]: this.config.apiKey,
          [REQUEST_ID_HEADER]: requestId,
          accept: "application/json",
          ...(payload !== undefined ? { "content-type": "application/json" } : {}),
        },
        body: payload ?? null,
        signal: AbortSignal.timeout(this.config.timeoutMs),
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
          // Attach the real request ID to cap errors (thrown before it was known).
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
      return { data: parsed, requestId };
    }
    throw new KestrelSdkError(parseErrorBody(parsed, requestId));
  }
}

/** Create a client. Throws `client.invalid_config` on any invalid input. */
export function createClient(config: ClientConfig): KestrelClient {
  return KestrelClient.create(config);
}
