-- Project API-key material hashes (SRS 19.2, FR-API-013; FR-PL-004).
--
-- Raw key material is never stored: only the SHA-256 hex digest of the full
-- token, which the caller is shown exactly once at issuance. Kept in its own
-- table so `project_api_keys` (0003) keeps its documented invariant of
-- holding metadata only. A row exists only for keys whose material this
-- service issued; metadata-only rows (older rows, fixtures) have none.

CREATE TABLE project_api_key_material (
  key_hash text PRIMARY KEY CHECK (key_hash ~ '^[0-9a-f]{64}$'),
  key_id uuid NOT NULL UNIQUE REFERENCES project_api_keys(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now()
);
