## Summary

<!-- What does this PR change and why? Link the issue. -->

Closes #

## Task / requirement

<!-- Task ID (e.g. P1-E03-T02) and requirement IDs (e.g. FR-API-003). -->

## Tests

<!-- Describe the tests added or changed. Paste the exact commands and results. -->

```text
cargo fmt --all -- --check
cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace
```

```text
npm run typecheck
npm run lint
npm run format:check
npm test
```

## Security questions (SECURITY.md section 3)

1. What untrusted input enters? How is it validated?
2. Who is allowed to do this? Where is authorization enforced?
3. What data is read or written? Is anything sensitive?
4. Can one tenant affect or see another? Which test proves not?
5. What is the worst abuse case? Which control and test cover it?
6. What happens on failure, timeout, or partial failure?
7. What new dependency or permission is introduced?
8. What is logged or audited? Are secrets absent?
9. What is the rollback or roll-forward plan?

## Checklist

- [ ] I linked the issue and kept this PR focused.
- [ ] I wrote or updated tests for every behavior change.
- [ ] I included a cross-tenant negative test for data paths.
- [ ] I ran the gates and pasted the real results.
- [ ] I answered the security questions.
- [ ] I updated docs, ARCHITECTURE.md, and MEMORY.md where reality changed.
- [ ] I listed what is not tested, not measured, or deferred.
- [ ] I did not include secrets, tokens, production data, or screenshots of them.
- [ ] I read and followed the Code of Conduct and CONTRIBUTING.md.

## Notes for reviewers

<!-- Anything specific you want reviewed, open questions, or follow-ups. -->
