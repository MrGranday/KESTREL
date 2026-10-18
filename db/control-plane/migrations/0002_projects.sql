-- SRS 11.2 control-plane schema: projects.
-- `name`/`updated_at` extend the SRS excerpt (it predates the project display
-- name and the update timestamp the control-plane API exposes); everything
-- else mirrors 11.2 verbatim, including the ref shape and tier allow-list.

CREATE TABLE projects (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  ref text NOT NULL UNIQUE CHECK (ref ~ '^[a-z0-9]{20}$'),
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 64),
  region text NOT NULL CHECK (char_length(region) BETWEEN 1 AND 32),
  tier text NOT NULL CHECK (tier IN ('S', 'D', 'E')),
  lifecycle text NOT NULL DEFAULT 'provisioning'
    CHECK (lifecycle IN ('provisioning', 'active', 'suspended', 'deleting', 'deleted', 'failed')),
  desired jsonb NOT NULL DEFAULT '{}'::jsonb,
  observed jsonb NOT NULL DEFAULT '{}'::jsonb,
  generation bigint NOT NULL DEFAULT 1 CHECK (generation >= 1),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX projects_org_created_idx ON projects (org_id, created_at, id);
