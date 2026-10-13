# PHASE-2 — Differentiation (weeks 16–28)

> Source: `docs/spec/SRS_v2.1.md` §16.1 row 2, §§7.1–7.5, §10.12–10.15.
> Exit criteria: user tests beat baseline workflow; non-technical cohort ships an app in ≤ 20 min; public beta.
> Depends: Phase 1 exit (protected CRUD + isolation suite green).
> Status: all PLANNED stub — expand into E-tasks when Phase 1 E08 is near done. Do NOT build in Phase 1.

## Planned epics (from SRS scope line)

| Epic | Scope | Requirement families | Depends |
|---|---|---|---|
| P2-E01 Branches + deploy DAG | Isolated DB per branch, own creds, data-less default + seed/include-data; merge workflow (clone→pull→health→configure→migrate→seed→deploy) | FR-BR-001..003, FR-DB-009 | P1-E08 |
| P2-E02 Policy simulator + generated tests | Grant-vs-policy-vs-WITH CHECK explanations, pgTAP emit, `kestrel test db` | FR-PS-003/004/009/010, FR-SD-001/002 | P1-E05-T03 |
| P2-E03 Time Machine + hibernation | PITR, trash, table/row restore with preview; hibernate/wake (p95 wake target to benchmark) | FR-TM-*, FR-HB-001..004 | P1-E08-T02 |
| P2-E04 Simple Mode | Describe-your-app, templates, rules builder, spreadsheet editor, admin generator, plain-language errors | FR-SM-*, ER-DX-003 | P2-E02 |
| P2-E05 Trace correlation + advisors | Clickable trace per failed request; query/perf + security advisors | FR-OB-010..014, FR-DB-011 | P1-E07 |
| P2-E06 Email primitive + importers | Email adapter + Supabase/CSV/Firebase importers; export round-trip in CI | FR-DX-030, FR-IM-* | P1-E06 |
| P2-E07 MCP + agent sandboxes | MCP server, scoped agent keys, sandbox branches, approvals; 0 unapproved prod writes | FR-AG-*, §20 | P2-E01 |

## Notes

- Detail each epic into T-tasks (ID, acceptance, tests) in a follow-up PR once P1-E08 starts. Keep Simple Mode + agents behind approvals (SRS §5.2: no AI prod writes without human approval).
