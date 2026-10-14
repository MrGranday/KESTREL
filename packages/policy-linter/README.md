# `@kestrel/policy-linter` (heuristic v1)

Text-based RLS policy checks (FR-PS-009 subset, FR-SD-002): missing `TO`,
`FOR ALL`, UPDATE-without-SELECT, null-unsafe `auth.uid()`, `user_metadata`
use, unwrapped helpers, views without `security_invoker`.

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
