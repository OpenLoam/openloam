-- SQL test for get_admin_users: course titles only for free/paid (migration 20261201100000).
-- Runs locally against `supabase start` (never against production):
--   docker exec -i supabase_db_<project_id> psql -U postgres -v ON_ERROR_STOP=1 -X < supabase/tests/admin_users_aktiva.sql
-- Everything happens in a transaction that is rolled back. Every check prints "OK ..."
-- (NOTICE) or raises an error that stops the script.
--
-- Admin + a participant with one enrollment per status in six different courses.

BEGIN;

INSERT INTO auth.users (id, email, instance_id, aud, role)
VALUES
  ('a0000000-0000-4000-8000-000000000001', 'admin@test.invalid',     '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated'),
  ('a0000000-0000-4000-8000-000000000002', 'deltagare@test.invalid', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated'),
  ('a0000000-0000-4000-8000-000000000003', 'vanlig@test.invalid',    '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated');

INSERT INTO public.profiles (id, email)
SELECT id, email FROM auth.users WHERE email LIKE '%@test.invalid'
ON CONFLICT (id) DO NOTHING;
UPDATE public.profiles SET is_admin = true WHERE id = 'a0000000-0000-4000-8000-000000000001';

INSERT INTO public.courses (id, title, slug, is_published, is_free) VALUES
  ('c0000000-0000-4000-8000-000000000001', 'T free',      'test-free',      true, true),
  ('c0000000-0000-4000-8000-000000000002', 'T paid',      'test-paid',      true, false),
  ('c0000000-0000-4000-8000-000000000003', 'T pending',   'test-pending',   true, false),
  ('c0000000-0000-4000-8000-000000000004', 'T refunded',  'test-refunded',  true, false),
  ('c0000000-0000-4000-8000-000000000005', 'T failed',    'test-failed',    true, false),
  ('c0000000-0000-4000-8000-000000000006', 'T removed',   'test-removed',   true, false);
INSERT INTO public.cohorts (id, course_id, name, start_date, is_default)
SELECT ('f' || substr(c.id::text, 2))::uuid, c.id, 'Standard', current_date, true
FROM public.courses c WHERE c.slug LIKE 'test-%';

-- the removed row must have removed_at and status_before_removal (CHECK enrollments_removed_consistent)
INSERT INTO public.enrollments (user_id, course_id, cohort_id, payment_status, removed_at, status_before_removal)
SELECT 'a0000000-0000-4000-8000-000000000002', c.id, ('f' || substr(c.id::text, 2))::uuid,
       substr(c.slug, 6),
       CASE WHEN c.slug = 'test-removed' THEN now() END,
       CASE WHEN c.slug = 'test-removed' THEN 'paid' END
FROM public.courses c WHERE c.slug LIKE 'test-%';

-- 1. Admin sees only free/paid
DO $$
DECLARE titles text[];
BEGIN
  PERFORM set_config('request.jwt.claims',
    json_build_object('sub', 'a0000000-0000-4000-8000-000000000001', 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  SELECT course_titles INTO titles FROM public.get_admin_users()
  WHERE id = 'a0000000-0000-4000-8000-000000000002';
  RESET ROLE;
  IF titles IS DISTINCT FROM ARRAY['T free', 'T paid'] THEN
    RAISE EXCEPTION 'FAIL 1: expected {T free,T paid}, got %', titles;
  END IF;
  RAISE NOTICE 'OK 1 only free/paid visible (pending/refunded/failed/removed hidden)';
END $$;

-- 2. A user without enrollments gets an empty list
DO $$
DECLARE titles text[];
BEGIN
  PERFORM set_config('request.jwt.claims',
    json_build_object('sub', 'a0000000-0000-4000-8000-000000000001', 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  SELECT course_titles INTO titles FROM public.get_admin_users()
  WHERE id = 'a0000000-0000-4000-8000-000000000003';
  RESET ROLE;
  IF titles IS DISTINCT FROM ARRAY[]::text[] THEN
    RAISE EXCEPTION 'FAIL 2: expected an empty list, got %', titles;
  END IF;
  RAISE NOTICE 'OK 2 no enrollment gives an empty list';
END $$;

-- 3. Non-admin is denied
DO $$
BEGIN
  PERFORM set_config('request.jwt.claims',
    json_build_object('sub', 'a0000000-0000-4000-8000-000000000002', 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  BEGIN
    PERFORM * FROM public.get_admin_users();
    RESET ROLE;
    RAISE EXCEPTION 'FAIL 3: non-admin was allowed to call get_admin_users';
  EXCEPTION WHEN OTHERS THEN
    RESET ROLE;
    IF SQLERRM LIKE 'FAIL 3%' THEN RAISE; END IF;
  END;
  RAISE NOTICE 'OK 3 non-admin is denied';
END $$;

-- 4. anon cannot run the function
DO $$
BEGIN
  IF has_function_privilege('anon', 'public.get_admin_users()', 'EXECUTE') THEN
    RAISE EXCEPTION 'FAIL 4: anon has EXECUTE';
  END IF;
  RAISE NOTICE 'OK 4 anon lacks EXECUTE';
END $$;

ROLLBACK;
