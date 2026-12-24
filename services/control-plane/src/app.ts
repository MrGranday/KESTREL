/**
 * Control-plane app factory — P1-E02-T01/T03 (partial), ADR-011 (Fastify).
 *
 * Contract-first: every route validates input with strict JSON schemas
 * (allow-list; `additionalProperties: false` on write bodies, SEC-CODE-01),
 * every failure returns the SRS §11.4 error shape, every response carries
 * `x-request-id`. Routes are registered in {@link registerRoutes} over the
 * in-memory `ControlStore` (+ `IdempotencyStore`) stand-in; auth arrives with
 * the ADR-012 IdP and the control database replaces the store later.
 *
 * Bounds: 1 MiB bodies, 10 s connections, 8 s requests (SEC-CODE-07).
 * Logging is OFF until the ADR-016 pipeline exists (never log bodies).
 */

import Fastify from "fastify";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { REQUEST_ID_HEADER, errorBody, newRequestId, resolveRequestId } from "./errors.ts";
import { InputError } from "./errors.ts";
import type { ControlErrorCode } from "./errors.ts";
import { InMemoryIdempotencyStore } from "./idempotency.ts";
import type { IdempotencyStore } from "./idempotency.ts";
import type { WarmDatabasePool } from "./project-database-pool.ts";
import { registerRoutes } from "./routes.ts";
import { InMemoryControlStore } from "./store.ts";
import type { ControlStore } from "./store.ts";
import spec from "../../../packages/schemas/control-plane.openapi.json" with { type: "json" };

declare module "fastify" {
  interface FastifyRequest {
    requestId: string;
  }
}

const MAX_BODY_BYTES = 1_048_576;

function fail(
  code: ControlErrorCode,
  message: string,
  requestId: string,
  status: number,
  retryable = false,
): { status: number; body: ReturnType<typeof errorBody> } {
  return { status, body: errorBody({ code, message, requestId, retryable }) };
}

/** Injectable singletons; defaults are fresh per app (tests build many). */
export interface AppOptions {
  readonly store?: ControlStore;
  readonly idempotency?: IdempotencyStore;
  readonly now?: () => number;
  readonly projectDatabasePool?: WarmDatabasePool | null;
}

export function buildApp(options: AppOptions = {}): FastifyInstance {
  const store = options.store ?? new InMemoryControlStore();
  const idempotency = options.idempotency ?? new InMemoryIdempotencyStore();
  const now = options.now ?? ((): number => Date.now());

  const app = Fastify({
    logger: false,
    bodyLimit: MAX_BODY_BYTES,
    connectionTimeout: 10_000,
    requestTimeout: 8_000,
    ajv: {
      // Fastify AJV defaults are NOT fail-closed for write APIs and are
      // overridden here (verified against the installed version's
      // default-ajv-options.js):
      // - removeAdditional:true silently strips unknown fields; SEC-CODE-01
      //   requires REJECTING them, so false (our schemas use
      //   additionalProperties:false → 400).
      // - coerceTypes:'array' silently coerces scalars (e.g. 42 → "42");
      //   untrusted input must not be retyped, so false (strict types).
      customOptions: { removeAdditional: false, coerceTypes: false },
    },
  });

  app.decorateRequest("requestId", "");

  app.addHook("onRequest", (request: FastifyRequest, reply, done: () => void) => {
    request.requestId = resolveRequestId(request.headers[REQUEST_ID_HEADER]);
    reply.header(REQUEST_ID_HEADER, request.requestId);
    done();
  });

  app.setNotFoundHandler((request: FastifyRequest, reply) => {
    const { status, body } = fail("control.not_found", "Route not found.", request.requestId, 404);
    void reply.code(status).send(body);
  });

  app.setErrorHandler((error: Error, request: FastifyRequest, reply) => {
    // Domain validation errors are client errors (never 500).
    if (error instanceof InputError) {
      const { status, body } = fail(
        "control.bad_request",
        "Invalid request.",
        request.requestId,
        400,
      );
      void reply.code(status).send(body);
      return;
    }
    // Fail closed with generic messages only: any client-side Fastify
    // failure (validation, bad content-type, oversized body, …) is a 400;
    // anything else is a 500. Never leak err.message (schema internals).
    const statusCode = (error as unknown as { statusCode?: unknown }).statusCode;
    const mapped =
      typeof statusCode === "number" && statusCode >= 400 && statusCode < 500
        ? fail("control.bad_request", "Invalid request.", request.requestId, 400)
        : fail("internal.error", "Internal error.", request.requestId, 500);
    void reply.code(mapped.status).send(mapped.body);
  });

  app.get("/health", (request: FastifyRequest) => {
    return { status: "ok", request_id: request.requestId };
  });

  app.get("/v1/openapi.json", () => {
    return spec;
  });

  registerRoutes(app, {
    store,
    idempotency,
    now,
    projectDatabasePool: options.projectDatabasePool ?? null,
  });

  return app;
}

/** Shared request-ID minter for tests and future middleware. */
export { newRequestId };
