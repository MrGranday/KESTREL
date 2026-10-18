-- Durable HTTP idempotency cache (SRS 11.4: `Idempotency-Key` on POST/PATCH
-- with a 24 h replay window). Mirrors the in-memory `IdempotencyStore` so a
-- completed write can be replayed after a restart: `(scope, key)` is the
-- logical operation, `request_hash` detects a key reused for a DIFFERENT
-- request (a conflict, fail closed), a NULL `response` marks a claim that is
-- still in flight, and `expires_at` bounds the replay window.
--
-- This is deliberately separate from `operations` (0005): that table logs
-- project-scoped provisioning steps and its UNIQUE (project_id, idempotency_key)
-- treats a NULL project_id as distinct, so it cannot guard non-project scopes
-- (e.g. orgs.create) nor store the replay response. HTTP idempotency is its own
-- extension beyond the SRS 11.2 excerpt (like projects.name/updated_at).

CREATE TABLE idempotency_keys (
  scope text NOT NULL CHECK (char_length(scope) BETWEEN 1 AND 128),
  key text NOT NULL CHECK (char_length(key) BETWEEN 1 AND 128),
  request_hash text NOT NULL CHECK (char_length(request_hash) BETWEEN 1 AND 128),
  response text,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (scope, key)
);

CREATE INDEX idempotency_keys_expires_at_idx ON idempotency_keys (expires_at);
