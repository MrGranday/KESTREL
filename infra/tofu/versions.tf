# KESTREL infrastructure — OpenTofu skeleton (P1-E01-T02, UNVALIDATED)
#
# Status: scaffold only. NOT for apply. No `tofu` binary and no AWS account
# are available in this environment, so `tofu fmt/validate/plan` have never
# run here. Before first apply: install OpenTofu, run fmt + validate, wire a
# partial S3 backend via -backend-config (bucket/key/region — never committed),
# and review against ADR-009 (AWS eu-central-1) + SECURITY §10.
#
# Layout when complete: versions.tf (this file) + variables.tf + modules/
# (network, k8s, kms, buckets per docs/architecture/ARCHITECTURE.md §3) + environments/
# (one .tfvars per env, NEVER committed — see .gitignore *.tfvars).

terraform {
  required_version = ">= 1.6.0"

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = ">= 5.0, < 7.0"
    }
  }

  # Partial backend: bucket/key/region supplied at init time, e.g.
  #   tofu init -backend-config=envs/managed.hcl
  # where envs/managed.hcl is local-only (git-ignored).
  backend "s3" {}
}
