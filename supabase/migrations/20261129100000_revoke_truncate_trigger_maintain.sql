-- Revoke TRUNCATE, TRIGGER, MAINTAIN and REFERENCES for anon/authenticated/PUBLIC.
-- The app uses none of them and PostgREST only exposes SELECT/INSERT/UPDATE/DELETE,
-- but TRUNCATE is not stopped by RLS: defence in several layers (CLAUDE.md, database security).

REVOKE TRUNCATE, TRIGGER, MAINTAIN, REFERENCES ON ALL TABLES IN SCHEMA public FROM anon, authenticated, PUBLIC;

-- New tables: the base schema revokes default privileges at the top, but the dump then added back
-- MAINTAIN for anon/authenticated (and the init REVOKE does not mention MAINTAIN). Close it here.
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  REVOKE TRUNCATE, TRIGGER, MAINTAIN, REFERENCES ON TABLES FROM anon, authenticated;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres
  REVOKE TRUNCATE, TRIGGER, MAINTAIN, REFERENCES ON TABLES FROM PUBLIC;

INSERT INTO public.admin_settings (key, value) VALUES ('schema_version', '20261129100000')
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
