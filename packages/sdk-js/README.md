# `@kestrel/sdk-js`

TypeScript SDK for Kestrel project APIs. **Partial scaffold (P1-E05-T04):** typed errors + core client + typed select + mutation/upsert/bulk-insert builders + `LIKE`-literal escaping. `execute()` arrives with the Data API HTTP contract (P1-E03-T02 has planner only).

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

Typed selects (validated locally, executed later):

```ts
interface Doc {
  readonly id: string;
  readonly owner_id: string;
}

const query = client
  .from<Doc>({ table: "docs", columns: ["id", "owner_id"] })
  .select("id")
  .where("owner_id", "eq", "user_1")
  .orderBy("id", "asc")
  .limit(25)
  .build(); // validated descriptor; unknown columns do not typecheck
```

Keyset pagination seeks past the last-seen row; multi-column seeks use a row-value comparison and require a single direction across the seek keys (all of which must be a leading prefix of the order keys):

```ts
const nextPage = client
  .from<Doc>({ table: "docs", columns: ["id", "owner_id"] })
  .select("id")
  .orderBy("owner_id", "asc")
  .orderBy("id", "asc")
  .keyset("owner_id", "id") // values bind at execution
  .limit(25)
  .build();
```

Typed mutations (validated locally, executed later):

```ts
const insert = client.insert<Doc>(schema, { id: "d1", owner_id: "user_1" }).returning("id").build();

const update = client
  .update<Doc>(schema, { owner_id: "user_2" })
  .where("id", "eq", "d1") // UPDATE/DELETE REQUIRE a filter — no full-table writes
  .returning("id")
  .build();

const remove = client.delete<Doc>(schema).where("id", "eq", "d1").build();

const upsert = client
  .upsert<Doc>(
    schema,
    { id: "d1", title: "t" },
    { on: ["id"], action: "update", set: ["title"] }, // or action: "nothing"
  )
  .returning("id")
  .build();

const bulk = client
  .bulkInsert<Doc>(schema, [
    { id: "d1", title: "a" },
    { id: "d2", title: "b" }, // every row must share the same columns
  ])
  .returning("id")
  .build();
```

Bounds mirror the server planner (`crates/data-api`): lowercase identifiers, 64 columns, 16 filters, 4 sort keys, limit 1..1000, `in` lists of 1..100 values, `IS NULL` tests that bind nothing, keyset seeking a leading prefix of the sort keys (one column, or a row-value comparison over a uniform-direction prefix); writes take 1..64 target columns with an optional `RETURNING` list and a mandatory `WHERE` for `UPDATE`/`DELETE`; upsert also takes a required `ON CONFLICT` target (1..64 columns) with `DO NOTHING` or `DO UPDATE` (a `set` list); bulk inserts take 1..1000 rows that share one column list (values flatten row-major). Values stay opaque (never rendered into strings client-side). Column names are canonical lowercase — matching Postgres and the server gate.

Literal `like`/`ilike` searches: the pattern operators bind verbatim (wildcards intentional), so escape a literal term first with `escapeLikeLiteral` — it uses the same `ESCAPE '\'` the planner pins:

```ts
import { escapeLikeLiteral } from "@kestrel/sdk-js";

const term = "50%_off";
const search = client
  .from<Doc>(schema)
  .select("id")
  .where("title", "ilike", `%${escapeLikeLiteral(term)}%`) // `%` and `_` match literally
  .build();
```

Every response carries a request ID (`x-request-id`); every error is a `KestrelSdkError` with `{ code, message, requestId, retryable }` per SRS §11.4.

## Security notes (read before shipping keys)

- The API key travels ONLY in the `apikey` header — never in URLs, errors, or logs. Tests assert this.
- Secret keys (`sb_secret_…`) MUST never ship in browser bundles (SRS FR-API-007). Use `isSecretKey()` to guard; prefer publishable keys client-side.
- `baseUrl` must be `https:` except loopback hosts, and must not contain credentials.
- Request/response bodies are bounded (`maxBodyBytes`); oversized or malformed bodies fail closed to `client.bad_response`.
- No automatic retries in this scaffold. Retry only with idempotency keys (docs/architecture/ARCHITECTURE.md §9) once mutating helpers exist.
- Paths are origin-pinned: absolute URLs and `..` segments are rejected.
