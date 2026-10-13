/**
 * Control-plane app factory — P1-E02-T01 (partial), ADR-011 (Fastify).
 *
 * Contract-first scaffold: every route validates input with JSON schemas
 * (allow-list; `additionalProperties: false` on write bodies, SEC-CODE-01),
 * every failure returns the SRS §11.4 error shape, every response carries
 * `x-request-id`. No auth yet (arrives with the ADR-012 IdP); no
 * persistence yet (arrives with the control database) — the org route
 * proves validation + wiring and answers 501.
 *
 * Bounds: 1 MiB bodies, 10 s connections, 8 s requests (SEC-CODE-07).
 * Logging is OFF until the ADR-016 pipeline exists (never log bodies).
 */

import Fastify from "fastify";
import type { FastifyInstance, FastifyRequest } from "fastify";
import {
  IDEMPOTENCY_KEY_HEADER,
  REQUEST_ID_HEADER,
  errorBody,
  newRequestId,
  resolveRequestId,
} from "./errors.ts";
import type { ControlErrorCode } from "./errors.ts";
import spec from "./openapi.json" with { type: "json" };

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

function isOrgCreate(body: unknown): body is { name: string } {
  if (typeof body !== "object" || body === null) return false;
  const name = (body as Record<string, unknown>)["name"];
  return typeof name === "string";
}

const orgBodySchema = {
  type: "object",
  required: ["name"],
  additionalProperties: false,
  properties: {
    name: { type: "string", minLength: 1, maxLength: 128 },
  },
} as const;

const idempotencyHeaderSchema = {
  type: "object",
  required: [IDEMPOTENCY_KEY_HEADER],
  properties: {
    [IDEMPOTENCY_KEY_HEADER]: { type: "string", minLength: 1, maxLength: 128 },
  },
} as const;

export function buildApp(): FastifyInstance {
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

  app.post<{ Body: unknown }>(
    "/v1/orgs",
    {
      schema: {
        body: orgBodySchema,
        headers: idempotencyHeaderSchema,
      },
    },
    (request: FastifyRequest, reply) => {
      // Schema validation already ran; re-narrow defensively (fail closed).
      if (!isOrgCreate(request.body)) {
        const { status, body } = fail(
          "control.bad_request",
          "Invalid request.",
          request.requestId,
          400,
        );
        return reply.code(status).send(body);
      }
      const { status, body } = fail(
        "control.not_implemented",
        "Organisations are not provisioned yet.",
        request.requestId,
        501,
      );
      return reply.code(status).send(body);
    },
  );

  return app;
}

/** Shared request-ID minter for tests and future middleware. */
export { newRequestId };
