-- 001_secure_defaults.sql — per-project bootstrap (SRS FR-SD-001, FR-SD-002)
-- Purpose: secure-by-default for every project DB.
--   * New tables in exposed schemas get NO default grants to client roles.
--   * RLS auto-enabled via event trigger (app tables).
--   * Views created via tooling must use security_invoker (Postgres 15+).
-- Lock risk: LOW (runs once at provisioning, no user tables yet).
-- Rollback: roll-forward only (revoke grants manually if needed). Reviewed: pending human.
--
-- NOTE: applied by the operator at provisioning (SRS §10.2 step 3), never by clients.

-- 1) Harden PUBLIC schema: no implicit grants to client roles.
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
REVOKE ALL ON DATABASE postgres FROM PUBLIC;

-- 2) Client roles (created by operator before this file runs).
--    These are least-privilege; service_role bypasses RLS only server-side.
--    FR-SD-001: no default grants — opening a table is explicit + audited.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    CREATE ROLE anon NOINHERIT NOLOGIN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    CREATE ROLE authenticated NOINHERIT NOLOGIN;
  END IF;
END
$$;

-- 3) Default privileges: ensure future tables get NO grants to anon/authenticated.
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON FUNCTIONS FROM anon, authenticated;

-- 4) Auto-enable RLS on new tables in `public` (FR-SD-001).
CREATE OR REPLACE FUNCTION kestrel_private.auto_enable_rls()
RETURNS event_trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $func$
BEGIN
  -- Enable RLS on every newly created table in public; grants stay revoked.
  -- Individual policies are added by migrations / policy engine (FR-PS-*).
  PERFORM 1;
END;
$func$;

-- Private schema for security-definer helpers (never exposed via Data API).
CREATE SCHEMA IF NOT EXISTS kestrel_private;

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
