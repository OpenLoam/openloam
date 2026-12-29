-- SQL test for migration 20261129120000: lesson_progress and reflections require an enrollment.
-- Runs locally against `supabase start` (never against production):
--   docker exec -i supabase_db_<project_id> psql -U postgres -v ON_ERROR_STOP=1 -X < supabase/tests/progress_kraver_anmalan.sql
-- Everything happens in a transaction that is rolled back. Every check prints "OK ..." or raises an error.
--
-- People: admin, instructor A (course A), instructor B (course B), participant (paid in A),
-- removed (removed in A), pending (pending in A), none (no enrollment), free (free in A).

BEGIN;

INSERT INTO auth.users (id, email, instance_id, aud, role)
SELECT ('a0000000-0000-4000-8000-00000000000' || n)::uuid, 'u' || n || '@test.invalid',
       '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated'
FROM generate_series(1, 9) n;

INSERT INTO public.profiles (id, email)
SELECT id, email FROM auth.users WHERE email LIKE '%@test.invalid'
ON CONFLICT (id) DO NOTHING;

-- 1 admin, 2 instructor A, 3 instructor B, 4 participant (paid), 5 removed, 6 pending, 7 none, 8 free
UPDATE public.profiles SET is_admin = true      WHERE id = 'a0000000-0000-4000-8000-000000000001';
UPDATE public.profiles SET is_instructor = true WHERE id IN ('a0000000-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000003');

INSERT INTO public.courses (id, title, slug, is_published, is_free) VALUES
  ('c0000000-0000-4000-8000-00000000000a', 'Kurs A', 'test-kurs-a', true, false),
  ('c0000000-0000-4000-8000-00000000000b', 'Kurs B', 'test-kurs-b', true, false);
INSERT INTO public.cohorts (id, course_id, name, start_date, is_default) VALUES
  ('f0000000-0000-4000-8000-00000000000a', 'c0000000-0000-4000-8000-00000000000a', 'Standard A', current_date, true),
  ('f0000000-0000-4000-8000-00000000000b', 'c0000000-0000-4000-8000-00000000000b', 'Standard B', current_date, true);
INSERT INTO public.course_instructors (course_id, user_id) VALUES
  ('c0000000-0000-4000-8000-00000000000a', 'a0000000-0000-4000-8000-000000000002'),
  ('c0000000-0000-4000-8000-00000000000b', 'a0000000-0000-4000-8000-000000000003');
INSERT INTO public.modules (id, course_id, title) VALUES
  ('d0000000-0000-4000-8000-00000000000a', 'c0000000-0000-4000-8000-00000000000a', 'Modul A');
INSERT INTO public.lessons (id, module_id, title, is_free_preview) VALUES
  ('e0000000-0000-4000-8000-00000000000a', 'd0000000-0000-4000-8000-00000000000a', 'Lektion A', false),
  ('e0000000-0000-4000-8000-00000000000c', 'd0000000-0000-4000-8000-00000000000a', 'Förhandsvisning A', true);

INSERT INTO public.enrollments (user_id, course_id, cohort_id, payment_status) VALUES
  ('a0000000-0000-4000-8000-000000000004', 'c0000000-0000-4000-8000-00000000000a', 'f0000000-0000-4000-8000-00000000000a', 'paid'),
  ('a0000000-0000-4000-8000-000000000005', 'c0000000-0000-4000-8000-00000000000a', 'f0000000-0000-4000-8000-00000000000a', 'paid'),
  ('a0000000-0000-4000-8000-000000000006', 'c0000000-0000-4000-8000-00000000000a', 'f0000000-0000-4000-8000-00000000000a', 'pending'),
  ('a0000000-0000-4000-8000-000000000008', 'c0000000-0000-4000-8000-00000000000a', 'f0000000-0000-4000-8000-00000000000a', 'free');

-- Participant 5 has progress and a reflection from before the removal
INSERT INTO public.lesson_progress (user_id, lesson_id) VALUES
  ('a0000000-0000-4000-8000-000000000005', 'e0000000-0000-4000-8000-00000000000a');
INSERT INTO public.reflections (user_id, lesson_id, response_text, visibility) VALUES
  ('a0000000-0000-4000-8000-000000000005', 'e0000000-0000-4000-8000-00000000000a', 'gammal', 'private');
UPDATE public.enrollments
   SET payment_status = 'removed', removed_at = now(), status_before_removal = 'paid'
 WHERE user_id = 'a0000000-0000-4000-8000-000000000005';

CREATE FUNCTION pg_temp.as_user(p_uid uuid, p_sql text) RETURNS text
LANGUAGE plpgsql AS $$
DECLARE n int;
BEGIN
  PERFORM set_config('request.jwt.claims',
    CASE WHEN p_uid IS NULL THEN '' ELSE json_build_object('sub', p_uid, 'role', 'authenticated')::text END, true);
  SET LOCAL ROLE authenticated;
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
GRANT ALL ON FUNCTION pg_temp.as_user(uuid, text) TO PUBLIC;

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
  v_ia    uuid := 'a0000000-0000-4000-8000-000000000002';
  v_ib    uuid := 'a0000000-0000-4000-8000-000000000003';
  v_part  uuid := 'a0000000-0000-4000-8000-000000000004';
  v_rem   uuid := 'a0000000-0000-4000-8000-000000000005';
  v_pend  uuid := 'a0000000-0000-4000-8000-000000000006';
  v_none  uuid := 'a0000000-0000-4000-8000-000000000007';
  v_free  uuid := 'a0000000-0000-4000-8000-000000000008';
  lA uuid := 'e0000000-0000-4000-8000-00000000000a';
  lP uuid := 'e0000000-0000-4000-8000-00000000000c';
BEGIN
  -- ── lesson_progress: INSERT ───────────────────────────────────────────────
  PERFORM pg_temp.expect('1a paid participant can save progress',
    pg_temp.as_user(v_part, format('INSERT INTO public.lesson_progress (user_id, lesson_id) VALUES (%L, %L)', v_part, lA)), 'n=1');
  PERFORM pg_temp.expect('1b free participant can save progress',
    pg_temp.as_user(v_free, format('INSERT INTO public.lesson_progress (user_id, lesson_id) VALUES (%L, %L)', v_free, lA)), 'n=1');
  PERFORM pg_temp.expect('1c removed cannot save progress',
    pg_temp.as_user(v_rem, format('INSERT INTO public.lesson_progress (user_id, lesson_id) VALUES (%L, %L)', v_rem, lP)), 'fel 42501%');
  PERFORM pg_temp.expect('1d pending cannot save progress',
    pg_temp.as_user(v_pend, format('INSERT INTO public.lesson_progress (user_id, lesson_id) VALUES (%L, %L)', v_pend, lA)), 'fel 42501%');
  PERFORM pg_temp.expect('1e not enrolled cannot save progress',
    pg_temp.as_user(v_none, format('INSERT INTO public.lesson_progress (user_id, lesson_id) VALUES (%L, %L)', v_none, lA)), 'fel 42501%');
  PERFORM pg_temp.expect('1f not enrolled cannot either on a preview lesson',
    pg_temp.as_user(v_none, format('INSERT INTO public.lesson_progress (user_id, lesson_id) VALUES (%L, %L)', v_none, lP)), 'fel 42501%');
  PERFORM pg_temp.expect('1g cannot write on behalf of someone else',
    pg_temp.as_user(v_part, format('INSERT INTO public.lesson_progress (user_id, lesson_id) VALUES (%L, %L)', v_free, lP)), 'fel 42501%');

  -- ── Personal ──────────────────────────────────────────────────────────────
  PERFORM pg_temp.expect('2a admin without an enrollment can save progress',
    pg_temp.as_user(v_admin, format('INSERT INTO public.lesson_progress (user_id, lesson_id) VALUES (%L, %L)', v_admin, lA)), 'n=1');
  PERFORM pg_temp.expect('2b instructor A without an enrollment can save progress in an own course',
    pg_temp.as_user(v_ia, format('INSERT INTO public.lesson_progress (user_id, lesson_id) VALUES (%L, %L)', v_ia, lA)), 'n=1');
  PERFORM pg_temp.expect('2c instructor B cannot save progress in course A',
    pg_temp.as_user(v_ib, format('INSERT INTO public.lesson_progress (user_id, lesson_id) VALUES (%L, %L)', v_ib, lA)), 'fel 42501%');

  -- ── lesson_progress: existing rows (SELECT/DELETE untouched, UPDATE locked) ─
  PERFORM pg_temp.expect('3a removed still sees their old progress',
    pg_temp.as_user(v_rem, 'SELECT 1 FROM public.lesson_progress'), 'n=1');
  PERFORM pg_temp.expect('3b removed cannot rewrite their row',
    pg_temp.as_user(v_rem, format('UPDATE public.lesson_progress SET completed_at = now() WHERE user_id = %L', v_rem)), 'fel%');

  -- ── reflections ───────────────────────────────────────────────────────────
  PERFORM pg_temp.expect('4a paid participant can save a reflection',
    pg_temp.as_user(v_part, format($q$INSERT INTO public.reflections (user_id, lesson_id, response_text, visibility) VALUES (%L, %L, 'hej', 'admin')$q$, v_part, lA)), 'n=1');
  PERFORM pg_temp.expect('4b participant can change their own reflection',
    pg_temp.as_user(v_part, format($q$UPDATE public.reflections SET response_text = 'nytt' WHERE user_id = %L$q$, v_part)), 'n=1');
  PERFORM pg_temp.expect('4c removed cannot save a new reflection',
    pg_temp.as_user(v_rem, format($q$INSERT INTO public.reflections (user_id, lesson_id, response_text, visibility) VALUES (%L, %L, 'x', 'private')$q$, v_rem, lP)), 'fel 42501%');
  PERFORM pg_temp.expect('4d removed cannot change an old reflection',
    pg_temp.as_user(v_rem, format($q$UPDATE public.reflections SET response_text = 'ändrad' WHERE user_id = %L$q$, v_rem)), 'fel%');
  PERFORM pg_temp.expect('4e removed sees their old reflection',
    pg_temp.as_user(v_rem, 'SELECT 1 FROM public.reflections'), 'n=1');
  PERFORM pg_temp.expect('4f not enrolled cannot save a reflection',
    pg_temp.as_user(v_none, format($q$INSERT INTO public.reflections (user_id, lesson_id, response_text, visibility) VALUES (%L, %L, 'x', 'private')$q$, v_none, lA)), 'fel 42501%');
  PERFORM pg_temp.expect('4g pending cannot save a reflection',
    pg_temp.as_user(v_pend, format($q$INSERT INTO public.reflections (user_id, lesson_id, response_text, visibility) VALUES (%L, %L, 'x', 'private')$q$, v_pend, lA)), 'fel 42501%');
  PERFORM pg_temp.expect('4h admin can save a reflection without an enrollment',
    pg_temp.as_user(v_admin, format($q$INSERT INTO public.reflections (user_id, lesson_id, response_text, visibility) VALUES (%L, %L, 'x', 'private')$q$, v_admin, lA)), 'n=1');
  PERFORM pg_temp.expect('4i removed can delete their own reflection',
    pg_temp.as_user(v_rem, format('DELETE FROM public.reflections WHERE user_id = %L', v_rem)), 'n=1');

  -- ── Restored participant ──────────────────────────────────────────────────
  UPDATE public.enrollments SET payment_status = 'paid', removed_at = NULL, status_before_removal = NULL WHERE user_id = v_rem;
  PERFORM pg_temp.expect('5a restored participant can save again',
    pg_temp.as_user(v_rem, format($q$INSERT INTO public.reflections (user_id, lesson_id, response_text, visibility) VALUES (%L, %L, 'igen', 'private')$q$, v_rem, lA)), 'n=1');

  -- ── Funktionen ────────────────────────────────────────────────────────────
  PERFORM pg_temp.expect('6a anon cannot call can_write_lesson_data',
    (SELECT CASE WHEN has_function_privilege('anon', 'public.can_write_lesson_data(uuid)', 'EXECUTE') THEN 'öppen' ELSE 'stängd' END), 'stängd');

  RAISE NOTICE 'All checks passed';
END $$;

ROLLBACK;
