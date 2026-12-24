# Control plane (`@kestrel/control-plane`)

TypeScript/Fastify service (ADR-011): organisations, projects, keys, billing, audit. **Partial scaffold (P1-E02-T01):** contract-first app with schema validation, structured errors, and request IDs. No auth yet (ADR-012 IdP) and no persistence yet (control database) — validated org requests answer `501 control.not_implemented`.

## Run / test (Node ≥ 24.19.0)

```sh
npm install
npm run typecheck
npm test            # node --test, in-process via fastify.inject (no ports/DB)
npm run lint
npm run format:check
npm run dev         # watch mode on 127.0.0.1:3001 (PORT/HOST override)
```

## Config

Typed at startup, fail-fast: `PORT` (1..65535, default 3001), `HOST` (default `127.0.0.1`). No secrets in config or the repo (SEC-SEC-01).

## Security notes

- Write bodies use allow-list JSON schemas with `additionalProperties: false`; unknown fields → `400 control.bad_request`. Header schemas stay open (other headers allowed).
- Fastify AJV defaults are NOT fail-closed and are overridden in `src/app.ts` (verified against the installed `default-ajv-options.js`): `removeAdditional: true` would silently strip unknown fields, and `coerceTypes: 'array'` silently retypes scalars (e.g. `42` → `"42"`). Both are disabled — never rely on framework validation defaults without reading them.
- `POST /v1/orgs` requires `Idempotency-Key` (docs/architecture/ARCHITECTURE.md §9).
- Errors are generic (`Invalid request.` / `Internal error.`); AJV/Fastify internals never leak (tested). No stack traces, SQL, or hosts in responses.
- `x-request-id`: caller value used only if allow-listed (`[A-Za-z0-9_-]{1,128}`), else minted. Always returned.
- Bounds: 1 MiB bodies, 10 s connections, 8 s requests. Logger OFF until the ADR-016 pipeline exists (never log bodies).
- AuthN/Z: none yet — every route beyond `/health` and `/v1/openapi.json` must declare its permission when auth lands (SEC-AUTHZ-01); tenant scoping arrives with provisioning (SEC-TEN-01).
- API keys (`src/keys.ts`, pure classification): prefix allow-list, FR-API-014 role matrix (secret + user token → `authenticated`, never bypass), secret-from-browser guard as defence-in-depth only. Returns kind/role, never key material.
- Helpers (`src/refs.ts`, `src/pagination.ts`, `src/key-lifecycle.ts`): branded project refs, opaque keyset cursors with caps, rotation state machine (active → retiring + grace → revoked) with injected clocks. Key hashing/storage/last-used tracking live in the control DB (deferred).
