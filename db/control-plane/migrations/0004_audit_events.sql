-- Audit log (SRS 11.1 audit event: actor/action/target/time/outcome;
-- FR-PL-007). Append-only. `outcome` defaults to 'success'; the DTO does not
-- surface it yet (recorded here so the column exists before the repository
-- slice writes it).

CREATE TABLE audit_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  actor text NOT NULL CHECK (char_length(actor) BETWEEN 1 AND 128),
  action text NOT NULL CHECK (char_length(action) BETWEEN 1 AND 128),
  target text NOT NULL CHECK (char_length(target) BETWEEN 1 AND 128),
  at timestamptz NOT NULL DEFAULT now(),
  outcome text NOT NULL DEFAULT 'success' CHECK (outcome IN ('success', 'failure', 'denied')),
  from_status text
    CHECK (from_status IN ('provisioning', 'active', 'suspended', 'deleting', 'deleted', 'failed')),
  to_status text
    CHECK (to_status IN ('provisioning', 'active', 'suspended', 'deleting', 'deleted', 'failed'))
);

CREATE INDEX audit_events_at_idx ON audit_events (at, id);
