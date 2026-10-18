-- Durable, idempotent operation log (SRS 11.2 `operations`). The unique
-- (project_id, idempotency_key) pair is the durable idempotency guard the
-- in-memory IdempotencyStore stands in for; the repository slice will write it.

CREATE TABLE operations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid REFERENCES projects(id) ON DELETE CASCADE,
  kind text NOT NULL,
  idempotency_key text,
  state text NOT NULL,
  step int NOT NULL DEFAULT 0,
  error jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (project_id, idempotency_key)
);
