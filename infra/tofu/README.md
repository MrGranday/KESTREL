# `infra/tofu` — OpenTofu IaC (P1-E01-T02)

Target: AWS eu-central-1 (ADR-009). Layout per docs/architecture/ARCHITECTURE.md §3
(`network`, `k8s`, `kms`, `buckets` modules + GitOps manifests in `infra/`).

## Current state: SKELETON, not for apply

`versions.tf` (provider pin + partial S3 backend), `variables.tf`
(validated inputs), `main.tf` (provider + tags). Resource modules do not
exist yet. `tofu fmt/validate/plan` have **never run** — no tofu binary and
no AWS account in this environment. Anything here must be re-verified
before apply; treat every line as unreviewed.

## To proceed (human)

1. Install OpenTofu; run `tofu fmt -check -recursive` and `tofu validate`.
2. Create a state bucket + lock table out-of-band; keep identifiers local.
3. `tofu init -backend-config=<local.hcl>` (bucket/key/region/dynamodb) —
   backend files are git-ignored (`*.tfvars`, `*.tfstate*`, `.terraform/`).
4. `tofu plan` per environment (`preview` → `staging` → `production`);
   separate state per environment, never shared with production.
5. Credentials via environment/IAM role only — never in files, CI logs, or
   chat (SEC-SEC-01).
