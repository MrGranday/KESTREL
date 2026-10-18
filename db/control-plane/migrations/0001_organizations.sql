-- SRS 11.2 control-plane schema: organizations.
-- Ordered, checksummed migration (FR-DB-005 / FR-DX-004). Never edit an
-- applied migration: add a new file instead.

CREATE TABLE organizations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 128),
  plan text NOT NULL DEFAULT 'free' CHECK (char_length(plan) BETWEEN 1 AND 32),
  created_at timestamptz NOT NULL DEFAULT now()
);
