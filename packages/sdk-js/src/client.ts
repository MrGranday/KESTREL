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
 *   (ARCHITECTURE.md §9) once mutating helpers exist.
 */

import { KestrelSdkError, parseErrorBody } from "./errors.ts";
import { BulkInsertBuilder, MutationBuilder, SelectBuilder, UpsertBuilder } from "./resources.ts";
import type { TableSchema, UpsertOptions } from "./resources.ts";

/** Header names mandated by SRS §19.2 / §11.4. */
export const API_KEY_HEADER = "apikey";
export const REQUEST_ID_HEADER = "x-request-id";

/** Key prefixes for opaque project keys (SRS FR-API-013). */
const PUBLISHABLE_PREFIX = "sb_publishable_";
const SECRET_PREFIX = "sb_secret_";

/** Bounds mirror `crates/common` RequestLimits (SEC-CODE-07). */
export const DEFAULT_TIMEOUT_MS = 8000;
export const MAX_TIMEOUT_MS = 60000;
export const DEFAULT_MAX_BODY_BYTES = 1_048_576; // 1 MiB
export const MAX_BODY_CAP_BYTES = 25 * 1024 * 1024; // 25 MiB
const MAX_API_KEY_LENGTH = 256;
const MAX_QUERY_PARAMS = 50;
const MAX_QUERY_ENTRY_LENGTH = 1024;
const REQUEST_ID_RANDOM_CHARS = 26;

const HTTP_METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE"] as const;
export type HttpMethod = (typeof HTTP_METHODS)[number];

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

function invalidConfig(message: string): KestrelSdkError {
  return new KestrelSdkError({
    code: "client.invalid_config",
    message,
    requestId: "req_none",
    retryable: false,
  });
}

function isLoopback(hostname: string): boolean {
  return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "::1";
}

/** Whether the configured key is a privileged secret key (never browser-safe). */
export function isSecretKey(apiKey: string): boolean {
  return apiKey.startsWith(SECRET_PREFIX);
}

/** Generate a `req_` + 26-hex request ID (uniqueness only, not a secret). */
export function newRequestId(): string {
  const bytes = new Uint8Array(13);
  crypto.getRandomValues(bytes);
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return `req_${hex.slice(0, REQUEST_ID_RANDOM_CHARS)}`;
}

function resolveConfig(config: ClientConfig): ResolvedConfig {
  if (typeof config.baseUrl !== "string" || config.baseUrl.length === 0) {
    throw invalidConfig("baseUrl must be a non-empty string.");
  }
  let baseUrl: URL;
  try {
    baseUrl = new URL(config.baseUrl);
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
  const timeoutMs = config.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  if (!Number.isInteger(timeoutMs) || timeoutMs <= 0 || timeoutMs > MAX_TIMEOUT_MS) {
    throw invalidConfig("timeoutMs must be an integer in 1..60000.");
  }
  const maxBodyBytes = config.maxBodyBytes ?? DEFAULT_MAX_BODY_BYTES;
  if (!Number.isInteger(maxBodyBytes) || maxBodyBytes <= 0 || maxBodyBytes > MAX_BODY_CAP_BYTES) {
    throw invalidConfig("maxBodyBytes must be an integer in 1..25MiB.");
  }
  return { baseUrl, apiKey: config.apiKey, timeoutMs, maxBodyBytes };
}

function buildUrl(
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
async function readCappedBody(response: Response, maxBytes: number): Promise<string> {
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
