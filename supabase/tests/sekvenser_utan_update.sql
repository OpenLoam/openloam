-- SQL test for migration 20261129160000: anon/authenticated may not UPDATE (setval)
-- sequences but keep USAGE/SELECT (nextval). A new sequence inherits default privileges.
-- Runs locally against `supabase start` (never against production):
--   docker exec -i supabase_db_<project_id> psql -U postgres -v ON_ERROR_STOP=1 -X < supabase/tests/sekvenser_utan_update.sql
-- Everything happens in a transaction that is rolled back.

BEGIN;

CREATE SEQUENCE public.test_seq_189;

DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF has_sequence_privilege(r, 'public.test_seq_189', 'UPDATE') THEN
      RAISE EXCEPTION 'FAIL: % has UPDATE on a new sequence', r;
    END IF;
    IF NOT has_sequence_privilege(r, 'public.test_seq_189', 'USAGE')
       OR NOT has_sequence_privilege(r, 'public.test_seq_189', 'SELECT') THEN
      RAISE EXCEPTION 'FAIL: % lacks USAGE/SELECT on a new sequence', r;
    END IF;
    RAISE NOTICE 'OK % without UPDATE, with USAGE/SELECT', r;
  END LOOP;
  IF NOT has_sequence_privilege('service_role', 'public.test_seq_189', 'UPDATE') THEN
    RAISE EXCEPTION 'FAIL: service_role has lost UPDATE';
  END IF;
END $$;

-- Functional: setval is denied, nextval works.
SET LOCAL ROLE anon;
SELECT nextval('public.test_seq_189');
DO $$
BEGIN
  PERFORM setval('public.test_seq_189', 1000);
  RAISE EXCEPTION 'FAIL: anon could run setval';
EXCEPTION WHEN insufficient_privilege THEN
  RAISE NOTICE 'OK anon is denied setval';
END $$;
RESET ROLE;

-- Check 15 should not flag anything for the test sequence.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
             CROSS JOIN LATERAL aclexplode(c.relacl) a
             LEFT JOIN pg_roles r ON r.oid = a.grantee
             WHERE n.nspname = 'public' AND c.relkind = 'S'
               AND (a.grantee = 0 OR r.rolname IN ('anon', 'authenticated'))
               AND a.privilege_type NOT IN ('USAGE', 'SELECT')) THEN
    RAISE EXCEPTION 'FAIL: an extra sequence privilege remains';
  END IF;
  RAISE NOTICE 'OK no extra sequence privileges';
END $$;

ROLLBACK;
