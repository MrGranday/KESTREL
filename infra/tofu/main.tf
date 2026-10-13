# Provider wiring — region from variables; consistent tags everywhere.
# No credentials here: auth comes from the environment / IAM role at apply
# time (SEC-SEC-01 — credentials never enter the repo).

provider "aws" {
  region = var.region

  default_tags {
    tags = {
      project     = var.project
      environment = var.environment
      managed_by  = "opentofu"
    }
  }
}

# Modules arrive with P1-E01-T02 follow-ups (network, k8s, kms, buckets).
# Each module gets its own directory + README + plan/apply test notes.
