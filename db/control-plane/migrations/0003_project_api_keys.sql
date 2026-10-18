-- API-key metadata (SRS 11.2 key metadata; FR-API-011/FR-API-013).
-- Metadata only: no key material, hash, or secret is ever stored here
-- (SRS 19.2; secrets are shown once and held by the caller).

CREATE TABLE project_api_keys (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('publishable', 'secret')),
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 64),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'retiring', 'revoked')),
  created_at timestamptz NOT NULL DEFAULT now(),
  grace_until timestamptz,
  last_used_at timestamptz
);

CREATE INDEX project_api_keys_project_created_idx ON project_api_keys (project_id, created_at, id);
