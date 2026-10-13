# Shared variables — values come from per-environment .tfvars (git-ignored).
# Every variable is validated; unknown inputs fail at plan time.

variable "region" {
  description = "AWS region for the managed deployment (ADR-009)."
  type        = string
  default     = "eu-central-1"

  validation {
    condition     = can(regex("^[a-z]{2}-[a-z]+-[0-9]$", var.region))
    error_message = "Region must look like eu-central-1."
  }
}

variable "project" {
  description = "Slug used in tags and resource-name prefixes."
  type        = string
  default     = "kestrel"

  validation {
    condition     = can(regex("^[a-z][a-z0-9-]{1,30}$", var.project))
    error_message = "Project must be a lowercase slug."
  }
}

variable "environment" {
  description = "Deployment environment. Production state is never shared with other envs."
  type        = string

  validation {
    condition     = contains(["preview", "staging", "production"], var.environment)
    error_message = "Environment must be preview, staging, or production."
  }
}
