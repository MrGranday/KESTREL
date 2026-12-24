# Review Policy

Reviews protect correctness, security, and contributor experience. This policy
sets expectations for authors and reviewers.

## For authors

- Keep PRs focused: one task or issue, ideally under about 400 changed lines.
- Fill in the PR template, including commands run and results.
- Link the issue and state what is not tested or deferred.
- Answer the SECURITY.md section 3 questions.
- Do not ask for review until CI is green or the failure is explained.
- Do not force-push while a review is active without a comment.

## For reviewers

- Respond within seven business days. If you cannot, say so and suggest
  another reviewer.
- Review the tests first: do they prove the acceptance criteria?
- Review security-sensitive changes with the SECURITY.md checklist.
- Distinguish blocking issues from suggestions. Say which is which.
- Be specific and kind. Explain the why, not only the what.
- Approve only when required checks are green and the scope is complete.

## Required checks

| Change type | Required |
|---|---|
| Docs only | Link check, markdown lint if configured, one maintainer approval |
| Rust code | fmt, clippy `-D warnings`, check, tests |
| TypeScript code | typecheck, lint, format check, tests |
| Data path or endpoint | Above plus integration and cross-tenant negative test |
| Auth, crypto, keys, billing, restore | Above plus qualified human security review |
| Migration | Above plus upgrade/drift tests and rollback note |

## AI-assisted review

AI tools may help find issues, but they do not replace human review for
security-critical paths. Authors remain responsible for understanding and
testing every line.

## Merging

- Squash merge with a Conventional Commit title and task ID.
- Do not merge with failing or flaky required checks.
- Delete the branch after merge.
- Update the changelog or release notes when user-facing behavior changes.

## Escalation

If author and reviewer disagree:

1. Clarify the acceptance criteria in the issue.
2. Bring in a second reviewer or maintainer.
3. For architecture or public contracts, open or update an ADR.
4. Maintainers make the final call and record the rationale.
