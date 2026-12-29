-- Revoke UPDATE on sequences for anon/authenticated/PUBLIC (follow-up to #158).
-- The base schema gave anon and authenticated ALL on sequences in public as default privileges.
-- ALL = USAGE, SELECT and UPDATE, and UPDATE allows setval(). RLS does not protect sequences.
--
-- Sequences in public at the time of the migration: none. All tables use uuid keys
-- (no serial/identity columns, no CREATE SEQUENCE in the migrations), so no
-- INSERT policy depends on nextval. The revocation is therefore a safeguard for future tables.
-- USAGE and SELECT are kept: nextval() needs USAGE, so a future serial column keeps
-- working on INSERT via RLS. service_role and postgres keep their privileges.
-- Functions (EXECUTE) are already revoked by default and need nothing more.

REVOKE UPDATE ON ALL SEQUENCES IN SCHEMA public FROM anon, authenticated, PUBLIC;

-- New sequences (e.g. for a future serial column).
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  REVOKE UPDATE ON SEQUENCES FROM anon, authenticated;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres
  REVOKE UPDATE ON SEQUENCES FROM PUBLIC;

INSERT INTO public.admin_settings (key, value) VALUES ('schema_version', '20261129160000')
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
