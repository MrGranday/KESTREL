-- 001_secure_defaults.sql -- per-project bootstrap (SRS FR-SD-001, FR-SD-002)
-- Purpose: secure-by-default for every project database.
--   * New tables in the exposed schema get NO default grants to client roles.
--   * RLS is enabled automatically on new public tables (event trigger).
--   * The private helper schema is never reachable through the Data API.
-- Idempotent: safe to re-run (provisioning is resumable, SRS 10.2).
-- Lock risk: LOW (runs once at provisioning; no user tables yet).
-- Rollback: roll-forward only (revoke grants manually if needed).
--
-- NOTE: applied by the control plane at provisioning (SRS 10.2 step 3), never
-- by clients.

-- 1) Private schema for SECURITY DEFINER helpers (never exposed via Data API).
CREATE SCHEMA IF NOT EXISTS kestrel_private;

-- 2) Harden the exposed schema: no implicit create rights for PUBLIC.
REVOKE CREATE ON SCHEMA public FROM PUBLIC;

-- 3) Revoke PUBLIC access to THIS database only (name is computed, never the
--    shared cluster template database).
DO $$
BEGIN
  EXECUTE format('REVOKE ALL ON DATABASE %I FROM PUBLIC', current_database());
END
$$;

-- 4) Client roles (least privilege). service_role bypasses RLS only
--    server-side; anon/authenticated are the RLS subjects.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    CREATE ROLE anon NOINHERIT NOLOGIN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    CREATE ROLE authenticated NOINHERIT NOLOGIN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    CREATE ROLE service_role NOINHERIT NOLOGIN BYPASSRLS;
  END IF;
END
$$;

-- 5) Default privileges: future objects get NO grants to client roles
--    (FR-SD-001: no default grants; opening a table is explicit + audited).
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON FUNCTIONS FROM anon, authenticated;

-- 6) Auto-enable RLS on every new `public` table (FR-SD-001). Grants stay
--    revoked; policies are added explicitly by migrations / policy engine.
CREATE OR REPLACE FUNCTION kestrel_private.auto_enable_rls()
RETURNS event_trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $func$
DECLARE
  cmd record;
BEGIN
  FOR cmd IN
    SELECT object_identity, schema_name
      FROM pg_event_trigger_ddl_commands()
     WHERE command_tag = 'CREATE TABLE'
  LOOP
    IF cmd.schema_name = 'public' THEN
      EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY', cmd.object_identity);
    END IF;
  END LOOP;
END;
$func$;

-- 7) Install the event trigger exactly once.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_event_trigger WHERE evtname = 'kestrel_auto_enable_rls'
  ) THEN
    CREATE EVENT TRIGGER kestrel_auto_enable_rls
      ON ddl_command_end
      WHEN TAG IN ('CREATE TABLE')
      EXECUTE FUNCTION kestrel_private.auto_enable_rls();
  END IF;
END
$$;
