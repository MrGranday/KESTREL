# `@kestrel/policy-linter` (heuristic v1 + parser assist)

Text-based RLS policy checks (FR-PS-009 subset, FR-SD-002, FR-DB-011): missing `TO`,
`FOR ALL`, UPDATE-without-SELECT, null-unsafe `auth.uid()`, `user_metadata`
use, unwrapped helpers, views without `security_invoker`, and
`missing-leading-index` (an `auth.uid()` equality column that leads no index
on its table — needs index metadata via `PolicyDef.indexes`, otherwise silent).

A focused parser (`src/parse.ts`: tokenizer + `CREATE POLICY` / `CREATE VIEW`
shapes with source offsets) assists table attribution where patterns cannot
reach (e.g. quoted names); anything it cannot parse falls back to the
heuristics. The full engine (simulator, generated tests) is Phase-2 work.

## Limits (read before trusting output)

Pattern matching, not a SQL parser: dollar-quoted bodies, exotic quoting,
and comments can fool individual rules. Empty output means “no findings
from these rules”, never “this policy is safe”. The parser-based engine
replaces these heuristics; the `Finding` shape stays stable.

```sh
npm install
npm run typecheck
npm test
npm run lint
npm run format:check
```
