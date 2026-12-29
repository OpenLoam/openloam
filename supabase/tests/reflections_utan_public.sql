-- SQL test for migration 20261129150000: the visibility 'public' on reflections is gone.
-- Runs locally against `supabase start` (never against production):
--   docker exec -i supabase_db_<project_id> psql -U postgres -v ON_ERROR_STOP=1 -X < supabase/tests/reflections_utan_public.sql
-- Everything happens in a transaction that is rolled back. Every check prints "OK ..." or raises an error.
--
-- People: 1 admin, 2 instructor A (course A), 3 instructor B (course B), 4 participant (paid in A),
-- 5 another participant (free in A).

BEGIN;

INSERT INTO auth.users (id, email, instance_id, aud, role)
SELECT ('a0000000-0000-4000-8000-00000000000' || n)::uuid, 'u' || n || '@test.invalid',
       '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated'
FROM generate_series(1, 5) n;

INSERT INTO public.profiles (id, email)
SELECT id, email FROM auth.users WHERE email LIKE '%@test.invalid'
ON CONFLICT (id) DO NOTHING;

UPDATE public.profiles SET is_admin = true      WHERE id = 'a0000000-0000-4000-8000-000000000001';
UPDATE public.profiles SET is_instructor = true WHERE id IN ('a0000000-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000003');

INSERT INTO public.courses (id, title, slug, is_published, is_free) VALUES
  ('c0000000-0000-4000-8000-00000000000a', 'Kurs A', 'test-kurs-a', true, false),
  ('c0000000-0000-4000-8000-00000000000b', 'Kurs B', 'test-kurs-b', true, false);
INSERT INTO public.course_instructors (course_id, user_id) VALUES
  ('c0000000-0000-4000-8000-00000000000a', 'a0000000-0000-4000-8000-000000000002'),
  ('c0000000-0000-4000-8000-00000000000b', 'a0000000-0000-4000-8000-000000000003');
INSERT INTO public.cohorts (id, course_id, name, start_date, is_default) VALUES
  ('f0000000-0000-4000-8000-00000000000a', 'c0000000-0000-4000-8000-00000000000a', 'Standard A', current_date, true);
INSERT INTO public.modules (id, course_id, title) VALUES
  ('d0000000-0000-4000-8000-00000000000a', 'c0000000-0000-4000-8000-00000000000a', 'Modul A');
INSERT INTO public.lessons (id, module_id, title) VALUES
  ('e0000000-0000-4000-8000-00000000000a', 'd0000000-0000-4000-8000-00000000000a', 'Lektion A'),
  ('e0000000-0000-4000-8000-00000000000b', 'd0000000-0000-4000-8000-00000000000a', 'Lektion B');
INSERT INTO public.enrollments (user_id, course_id, cohort_id, payment_status) VALUES
  ('a0000000-0000-4000-8000-000000000004', 'c0000000-0000-4000-8000-00000000000a', 'f0000000-0000-4000-8000-00000000000a', 'paid'),
  ('a0000000-0000-4000-8000-000000000005', 'c0000000-0000-4000-8000-00000000000a', 'f0000000-0000-4000-8000-00000000000a', 'free');

-- Participant 4 has an admin reflection on lesson A and a private one on lesson B (one per lesson).
INSERT INTO public.reflections (user_id, lesson_id, response_text, visibility) VALUES
  ('a0000000-0000-4000-8000-000000000004', 'e0000000-0000-4000-8000-00000000000a', 'till kursledningen', 'admin'),
  ('a0000000-0000-4000-8000-000000000004', 'e0000000-0000-4000-8000-00000000000b', 'hemlig', 'private');

-- Runs p_sql as p_role ('authenticated' with sub = p_uid, or 'anon').
CREATE FUNCTION pg_temp.as_role(p_role text, p_uid uuid, p_sql text) RETURNS text
LANGUAGE plpgsql AS $$
DECLARE n int;
BEGIN
  PERFORM set_config('request.jwt.claims',
    CASE WHEN p_uid IS NULL THEN json_build_object('role', p_role)::text
         ELSE json_build_object('sub', p_uid, 'role', p_role)::text END, true);
  EXECUTE format('SET LOCAL ROLE %I', p_role);
  BEGIN
    EXECUTE p_sql;
    GET DIAGNOSTICS n = ROW_COUNT;
    RESET ROLE;
    RETURN 'n=' || n;
  EXCEPTION WHEN OTHERS THEN
    RESET ROLE;
    RETURN 'fel ' || SQLSTATE || ': ' || SQLERRM;
  END;
END $$;
GRANT ALL ON FUNCTION pg_temp.as_role(text, uuid, text) TO PUBLIC;

CREATE FUNCTION pg_temp.expect(p_label text, p_got text, p_want text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  IF p_got NOT LIKE p_want THEN
    RAISE EXCEPTION '% — expected "%", got "%"', p_label, p_want, p_got;
  END IF;
  RAISE NOTICE 'OK % (%)', p_label, p_got;
END $$;

DO $$
DECLARE
  v_admin uuid := 'a0000000-0000-4000-8000-000000000001';
  v_instrA uuid := 'a0000000-0000-4000-8000-000000000002';
  v_instrB uuid := 'a0000000-0000-4000-8000-000000000003';
  v_part  uuid := 'a0000000-0000-4000-8000-000000000004';
  v_other uuid := 'a0000000-0000-4000-8000-000000000005';
  lA uuid := 'e0000000-0000-4000-8000-00000000000a';
  rpc text := format('SELECT * FROM public.get_reflections_for_lesson(%L, NULL)', 'e0000000-0000-4000-8000-00000000000a');
  rpcB text := format('SELECT * FROM public.get_reflections_for_lesson(%L, NULL)', 'e0000000-0000-4000-8000-00000000000b');
BEGIN
  -- ── Schemat ───────────────────────────────────────────────────────────────
  PERFORM pg_temp.expect('1a CHECK reflections_visibility_check exists',
    (SELECT count(*)::text FROM pg_constraint WHERE conname = 'reflections_visibility_check' AND conrelid = 'public.reflections'::regclass), '1');
  PERFORM pg_temp.expect('1b no policy on reflections mentions the public visibility',
    (SELECT count(*)::text FROM pg_policies WHERE schemaname = 'public' AND tablename = 'reflections'
       AND (policyname = 'Public reflections readable' OR coalesce(qual, '') LIKE '%''public''%')), '0');

  -- ── Skrivning ─────────────────────────────────────────────────────────────
  PERFORM pg_temp.expect('2a participant cannot create a public reflection',
    pg_temp.as_role('authenticated', v_part, format($q$INSERT INTO public.reflections (user_id, lesson_id, response_text, visibility) VALUES (%L, %L, 'x', 'public')$q$, v_part, lA)), 'fel 23514%');
  PERFORM pg_temp.expect('2b participant cannot change their own reflection to public',
    pg_temp.as_role('authenticated', v_part, format($q$UPDATE public.reflections SET visibility = 'public' WHERE user_id = %L$q$, v_part)), 'fel 23514%');
  PERFORM pg_temp.expect('2c private fungerar fortfarande',
    pg_temp.as_role('authenticated', v_other, format($q$INSERT INTO public.reflections (user_id, lesson_id, response_text, visibility) VALUES (%L, %L, 'p', 'private')$q$, v_other, lA)), 'n=1');
  PERFORM pg_temp.expect('2d admin-synlighet fungerar fortfarande',
    pg_temp.as_role('authenticated', v_other, format($q$UPDATE public.reflections SET visibility = 'admin' WHERE user_id = %L$q$, v_other)), 'n=1');
  DELETE FROM public.reflections WHERE user_id = v_other;

  -- ── Reading directly from the table ───────────────────────────────────────
  PERFORM pg_temp.expect('3a anon gets no rows (0 or denied)',
    CASE WHEN pg_temp.as_role('anon', NULL, 'SELECT 1 FROM public.reflections') IN ('n=0') OR pg_temp.as_role('anon', NULL, 'SELECT 1 FROM public.reflections') LIKE 'fel 42501%' THEN 'ok' ELSE 'läcker' END, 'ok');
  PERFORM pg_temp.expect('3b another participant does not see other people''s reflections',
    pg_temp.as_role('authenticated', v_other, 'SELECT 1 FROM public.reflections'), 'n=0');
  PERFORM pg_temp.expect('3c the participant sees their own two',
    pg_temp.as_role('authenticated', v_part, 'SELECT 1 FROM public.reflections'), 'n=2');
  PERFORM pg_temp.expect('3d admin sees the admin reflection but not the private one directly in the table',
    pg_temp.as_role('authenticated', v_admin, 'SELECT 1 FROM public.reflections WHERE user_id = ''a0000000-0000-4000-8000-000000000004'''), 'n=1');

  -- ── RPC get_reflections_for_lesson ────────────────────────────────────────
  PERFORM pg_temp.expect('4a another participant gets no rows via the RPC',
    pg_temp.as_role('authenticated', v_other, rpc), 'n=0');
  PERFORM pg_temp.expect('4b admin gets the admin reflection in plain text',
    pg_temp.as_role('authenticated', v_admin, rpc || ' WHERE NOT masked AND response_text = ''till kursledningen'''), 'n=1');
  PERFORM pg_temp.expect('4c admin: the private one (lesson B) is masked',
    pg_temp.as_role('authenticated', v_admin, rpcB || ' WHERE visibility = ''private'' AND masked AND response_text = '''''), 'n=1');
  PERFORM pg_temp.expect('4d instructor A gets the admin reflection',
    pg_temp.as_role('authenticated', v_instrA, rpc), 'n=1');
  PERFORM pg_temp.expect('4d2 instructor A does not see the private one',
    pg_temp.as_role('authenticated', v_instrA, rpcB), 'n=0');
  PERFORM pg_temp.expect('4e instructor B (another course) gets nothing',
    pg_temp.as_role('authenticated', v_instrB, rpc), 'n=0');
  PERFORM pg_temp.expect('4f anon cannot call the RPC',
    pg_temp.as_role('anon', NULL, rpc), 'fel 42501%');

  -- ── RPC get_all_reflections_for_admin ─────────────────────────────────────
  PERFORM pg_temp.expect('5a instructor A gets only the admin reflection',
    pg_temp.as_role('authenticated', v_instrA, 'SELECT * FROM public.get_all_reflections_for_admin(NULL)'), 'n=1');
  PERFORM pg_temp.expect('5b participant is denied',
    pg_temp.as_role('authenticated', v_part, 'SELECT * FROM public.get_all_reflections_for_admin(NULL)'), 'fel 42501%');

  RAISE NOTICE 'All checks passed';
END $$;

ROLLBACK;
