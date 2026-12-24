# `@kestrel/policy-linter` (parser engine + heuristic fallback)

Text-based RLS policy checks (FR-PS-001/009 subset, FR-SD-002, FR-DB-011):
missing `TO`, `FOR ALL`, UPDATE-without-SELECT, missing `WITH CHECK`,
null-unsafe `auth.uid()`, `user_metadata` use, unwrapped helpers (all zero-arg
`auth.<helper>()` calls), views without `security_invoker`, SECURITY DEFINER
functions without a pinned empty `search_path`, and `missing-leading-index`
(an `auth.uid()` equality column that leads no index on its table — needs
index metadata via `PolicyDef.indexes`, otherwise silent).

A focused parser (`src/parse.ts`: tokenizer + `CREATE POLICY` / `CREATE VIEW` /
`CREATE [OR REPLACE] FUNCTION` shapes with source offsets) now drives the
structural rules: the policy table, command (`FOR`), and roles (`TO`), the view
`security_invoker` option, and function security/search_path options come from
real tokens, so comments, string literals, and dollar-quoted bodies (including
bare `$$`) can no longer fool them. The expression rules (uid equality, helper
wrapping, `user_metadata`, and the uid-equality columns that feed
`missing-leading-index`) scan the parsed policy body (`USING` / `WITH CHECK`)
only, so identifiers in the policy **name** and comments **before** the body
no longer trigger them. Anything the parser cannot model falls back to
token-safe text heuristics, so behavior only improves.
The full expression engine (simulator, generated tests) is Phase-2 work.

## Limits (read before trusting output)

The expression rules are still pattern matching over the body text, but
comments _inside_ `USING` / `WITH CHECK` are stripped first (`stripComments`,
quote-aware), so they cannot fool the rules. String/quoting exotica inside a
value can still fool them, and the fallback path is pattern-based for shapes
the parser does not model (exotic quoting, comments anywhere in such
statements). Empty output means “no findings from these rules”, never “this
policy is safe”. The `Finding` shape stays stable.

```sh
npm install
npm run typecheck
npm test
npm run lint
npm run format:check
```
