# `@kestrel/sdk-js`

TypeScript SDK for Kestrel project APIs. **Partial scaffold (P1-E05-T04):** typed errors + core client only. Typed resource methods arrive with the full task once the Data API contract (P1-E03-T02) exists.

## Run / test

Requires Node ≥ 24.19.0 (see root `.nvmrc`). Zero runtime dependencies (global `fetch` only).

```sh
npm install
npm run typecheck   # tsc --noEmit (strict + noUncheckedIndexedAccess + exactOptionalPropertyTypes)
npm test            # node --test (built-in runner, no test framework dep)
npm run lint        # eslint: recommended + type-checked TS + security plugin (0 errors)
npm run format:check # prettier check
```

## Config

```ts
import { createClient } from "./src/index.ts";

const client = createClient({
  baseUrl: "https://<project-ref>.example.com", // https required; http only for loopback
  apiKey: "sb_publishable_…", // or sb_secret_… (server-side only, never browsers)
  timeoutMs: 8000, // optional, 1..60000
  maxBodyBytes: 1_048_576, // optional, 1..25MiB
});

const { data, requestId } = await client.request("/v1/things");
```

Every response carries a request ID (`x-request-id`); every error is a `KestrelSdkError` with `{ code, message, requestId, retryable }` per SRS §11.4.

## Security notes (read before shipping keys)

- The API key travels ONLY in the `apikey` header — never in URLs, errors, or logs. Tests assert this.
- Secret keys (`sb_secret_…`) MUST never ship in browser bundles (SRS FR-API-007). Use `isSecretKey()` to guard; prefer publishable keys client-side.
- `baseUrl` must be `https:` except loopback hosts, and must not contain credentials.
- Request/response bodies are bounded (`maxBodyBytes`); oversized or malformed bodies fail closed to `client.bad_response`.
- No automatic retries in this scaffold. Retry only with idempotency keys (ARCHITECTURE.md §9) once mutating helpers exist.
- Paths are origin-pinned: absolute URLs and `..` segments are rejected.
