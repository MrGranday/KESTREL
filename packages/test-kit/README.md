# `@kestrel/test-kit` (test-only)

Seeded RNG, fake clock, and synthetic tenant fixtures for suites that need
tenant isolation proof (notably `tests/isolation`, SECURITY SEC-TEN-05).

## Rules (docs/standards/TESTING.md §4)

- Synthetic data only — never production data, never real credentials.
  Fixture keys are visibly fake (`sb_*_test_…`) and carry no authority.
- One RNG / one clock per test; same seed replays the same fixtures.
- Importing this package from production code is a review failure.

```sh
npm install
npm run typecheck
npm test
npm run lint
npm run format:check
```
