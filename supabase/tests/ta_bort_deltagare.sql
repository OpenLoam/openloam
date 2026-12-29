-- SQL test for soft removal of participants (migration 20261128100000).
-- Runs locally against `supabase start` (never against production):
--   docker exec -i supabase_db_<project_id> psql -U postgres -v ON_ERROR_STOP=1 -X < supabase/tests/ta_bort_deltagare.sql
-- Everything happens in a transaction that is rolled back. Every check prints "OK ..."
-- (NOTICE) or raises an error that stops the script.
--
-- People: admin, instructor A (course A + shared), instructor B (course B), participants 1 and 2.
-- Courses:  cA (A), cB (B), all published. Participant 1: paid in cA, free in cB.

BEGIN;

INSERT INTO auth.users (id, email, instance_id, aud, role)
VALUES
  ('a0000000-0000-4000-8000-000000000001', 'admin@test.invalid',     '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated'),
  ('a0000000-0000-4000-8000-000000000002', 'instra@test.invalid',    '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated'),
  ('a0000000-0000-4000-8000-000000000003', 'instrb@test.invalid',    '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated'),
  ('a0000000-0000-4000-8000-000000000004', 'deltagare@test.invalid', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated'),
  ('a0000000-0000-4000-8000-000000000005', 'deltagare2@test.invalid','00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated');

INSERT INTO public.profiles (id, email)
SELECT id, email FROM auth.users WHERE email LIKE '%@test.invalid'
ON CONFLICT (id) DO NOTHING;

UPDATE public.profiles SET is_admin = true      WHERE id = 'a0000000-0000-4000-8000-000000000001';
UPDATE public.profiles SET is_instructor = true WHERE id IN ('a0000000-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000003');

INSERT INTO public.courses (id, title, slug, is_published, is_free) VALUES
  ('c0000000-0000-4000-8000-00000000000a', 'Kurs A', 'test-kurs-a', true, false),
  ('c0000000-0000-4000-8000-00000000000b', 'Kurs B', 'test-kurs-b', true, true);
-- enrollments.cohort_id is NOT NULL: one default cohort per course.
INSERT INTO public.cohorts (id, course_id, name, start_date, is_default) VALUES
  ('f0000000-0000-4000-8000-00000000000a', 'c0000000-0000-4000-8000-00000000000a', 'Standard A', current_date, true),
  ('f0000000-0000-4000-8000-00000000000b', 'c0000000-0000-4000-8000-00000000000b', 'Standard B', current_date, true);
INSERT INTO public.course_instructors (course_id, user_id) VALUES
  ('c0000000-0000-4000-8000-00000000000a', 'a0000000-0000-4000-8000-000000000002'),
  ('c0000000-0000-4000-8000-00000000000b', 'a0000000-0000-4000-8000-000000000003');
INSERT INTO public.modules (id, course_id, title) VALUES
  ('d0000000-0000-4000-8000-00000000000a', 'c0000000-0000-4000-8000-00000000000a', 'Modul A');
INSERT INTO public.lessons (id, module_id, title) VALUES
  ('e0000000-0000-4000-8000-00000000000a', 'd0000000-0000-4000-8000-00000000000a', 'Lektion A');

INSERT INTO public.enrollments (user_id, course_id, cohort_id, payment_status) VALUES
  ('a0000000-0000-4000-8000-000000000004', 'c0000000-0000-4000-8000-00000000000a', 'f0000000-0000-4000-8000-00000000000a', 'paid'),
  ('a0000000-0000-4000-8000-000000000004', 'c0000000-0000-4000-8000-00000000000b', 'f0000000-0000-4000-8000-00000000000b', 'free'),
  ('a0000000-0000-4000-8000-000000000005', 'c0000000-0000-4000-8000-00000000000a', 'f0000000-0000-4000-8000-00000000000a', 'refunded');
INSERT INTO public.lesson_progress (user_id, lesson_id) VALUES
  ('a0000000-0000-4000-8000-000000000004', 'e0000000-0000-4000-8000-00000000000a');

-- Helper functions (disappear with the transaction)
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

-- Same as as_user but as anon
CREATE FUNCTION pg_temp.as_anon(p_sql text) RETURNS text
LANGUAGE plpgsql AS $$
DECLARE n int;
BEGIN
  PERFORM set_config('request.jwt.claims', '', true);
  SET LOCAL ROLE anon;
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
GRANT ALL ON FUNCTION pg_temp.as_anon(text) TO PUBLIC;

CREATE FUNCTION pg_temp.expect(p_label text, p_got text, p_want text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  IF p_got NOT LIKE p_want THEN
    RAISE EXCEPTION '% — expected "%", got "%"', p_label, p_want, p_got;
  END IF;
  RAISE NOTICE 'OK % (%)', p_label, p_got;
END $$;

-- ── Kontroller ──────────────────────────────────────────────────────────────
DO $$
DECLARE
  v_admin uuid := 'a0000000-0000-4000-8000-000000000001';
  v_ia    uuid := 'a0000000-0000-4000-8000-000000000002';
  v_ib    uuid := 'a0000000-0000-4000-8000-000000000003';
  v_part  uuid := 'a0000000-0000-4000-8000-000000000004';
  v_part2 uuid := 'a0000000-0000-4000-8000-000000000005';
  cA uuid := 'c0000000-0000-4000-8000-00000000000a';
  cB uuid := 'c0000000-0000-4000-8000-00000000000b';
  lA uuid := 'e0000000-0000-4000-8000-00000000000a';
BEGIN
  -- Before removal the participant has lesson access
  PERFORM pg_temp.expect('1a participant sees the lesson before removal',
    pg_temp.as_user(v_part, format('SELECT 1 FROM public.lessons WHERE id = %L', lA)), 'n=1');

  -- ── Permissions ───────────────────────────────────────────────────────────
  PERFORM pg_temp.expect('2a participant cannot call remove_enrollment',
    pg_temp.as_user(v_part, format('SELECT public.remove_enrollment(%L, %L)', cB, v_part)), 'fel 42501%');
  PERFORM pg_temp.expect('2b instructor B cannot remove in course A',
    pg_temp.as_user(v_ib, format('SELECT public.remove_enrollment(%L, %L)', cA, v_part)), 'fel 42501%');
  PERFORM pg_temp.expect('2c anon cannot call remove_enrollment',
    pg_temp.as_anon(format('SELECT public.remove_enrollment(%L, %L)', cA, v_part)), 'fel 42501%');
  PERFORM pg_temp.expect('2d participant cannot update the status directly',
    pg_temp.as_user(v_part, format($q$UPDATE public.enrollments SET payment_status = 'removed' WHERE user_id = %L$q$, v_part)), 'n=0');
  PERFORM pg_temp.expect('2e instructor A cannot update the status directly',
    pg_temp.as_user(v_ia, format($q$UPDATE public.enrollments SET payment_status = 'removed' WHERE course_id = %L$q$, cA)), 'n=0');
  PERFORM pg_temp.expect('2f a new free enrollment cannot be created as removed',
    pg_temp.as_user(v_part2, format($q$INSERT INTO public.enrollments (user_id, course_id, cohort_id, payment_status) VALUES (%L, %L, 'f0000000-0000-4000-8000-00000000000b', 'removed')$q$, v_part2, cB)), 'fel%');
  PERFORM pg_temp.expect('2g a new free enrollment cannot be created as paid',
    pg_temp.as_user(v_part2, format($q$INSERT INTO public.enrollments (user_id, course_id, cohort_id, payment_status) VALUES (%L, %L, 'f0000000-0000-4000-8000-00000000000b', 'paid')$q$, v_part2, cB)), 'fel%');
  PERFORM pg_temp.expect('2h an ordinary free enrollment still works',
    pg_temp.as_user(v_part2, format($q$INSERT INTO public.enrollments (user_id, course_id, cohort_id) VALUES (%L, %L, 'f0000000-0000-4000-8000-00000000000b')$q$, v_part2, cB)), 'n=1');

  -- ── Borttagning ───────────────────────────────────────────────────────────
  PERFORM pg_temp.expect('3a instructor A removes a participant in course A',
    pg_temp.as_user(v_ia, format('SELECT public.remove_enrollment(%L, %L)', cA, v_part)), 'n=1');
  IF (SELECT payment_status || '/' || status_before_removal || '/' || (removed_by = v_ia)::text
      FROM public.enrollments WHERE user_id = v_part AND course_id = cA) <> 'removed/paid/true' THEN
    RAISE EXCEPTION '3b status/previous status/removed_by came out wrong';
  END IF;
  RAISE NOTICE 'OK 3b status, previous status and removed_by';
  PERFORM pg_temp.expect('3c removed no longer sees the lesson',
    pg_temp.as_user(v_part, format('SELECT 1 FROM public.lessons WHERE id = %L', lA)), 'n=0');
  PERFORM pg_temp.expect('3d the progress remains',
    pg_temp.as_user(v_admin, format('SELECT 1 FROM public.lesson_progress WHERE user_id = %L', v_part)), 'n=1');
  PERFORM pg_temp.expect('3e the other enrollment (course B) is unaffected',
    pg_temp.as_user(v_part, format($q$SELECT 1 FROM public.enrollments WHERE course_id = %L AND payment_status = 'free'$q$, cB)), 'n=1');
  PERFORM pg_temp.expect('3f double removal gives P0002',
    pg_temp.as_user(v_ia, format('SELECT public.remove_enrollment(%L, %L)', cA, v_part)), 'fel P0002%');
  PERFORM pg_temp.expect('3g refunded cannot be removed',
    pg_temp.as_user(v_ia, format('SELECT public.remove_enrollment(%L, %L)', cA, v_part2)), 'fel P0002%');
  PERFORM pg_temp.expect('3h removed cannot create a new free row (unique)',
    pg_temp.as_user(v_part, format($q$INSERT INTO public.enrollments (user_id, course_id, cohort_id) VALUES (%L, %L, 'f0000000-0000-4000-8000-00000000000a')$q$, v_part, cA)), 'fel%');

  -- ── Restore ───────────────────────────────────────────────────────────────
  PERFORM pg_temp.expect('4a instructor B cannot restore in course A',
    pg_temp.as_user(v_ib, format('SELECT public.restore_enrollment(%L, %L)', cA, v_part)), 'fel 42501%');
  PERFORM pg_temp.expect('4b participant cannot restore themselves',
    pg_temp.as_user(v_part, format('SELECT public.restore_enrollment(%L, %L)', cA, v_part)), 'fel 42501%');
  PERFORM pg_temp.expect('4c refunded cannot be restored to paid',
    pg_temp.as_user(v_ia, format('SELECT public.restore_enrollment(%L, %L)', cA, v_part2)), 'fel P0002%');
  PERFORM pg_temp.expect('4d instructor A restores',
    pg_temp.as_user(v_ia, format('SELECT public.restore_enrollment(%L, %L)', cA, v_part)), 'n=1');
  IF (SELECT payment_status FROM public.enrollments WHERE user_id = v_part AND course_id = cA) <> 'paid'
     OR (SELECT removed_at FROM public.enrollments WHERE user_id = v_part AND course_id = cA) IS NOT NULL THEN
    RAISE EXCEPTION '4e restore gave the wrong status';
  END IF;
  RAISE NOTICE 'OK 4e status back to paid, removal fields cleared';
  PERFORM pg_temp.expect('4f lesson access back',
    pg_temp.as_user(v_part, format('SELECT 1 FROM public.lessons WHERE id = %L', lA)), 'n=1');
  PERFORM pg_temp.expect('4g admin can remove in any course (free → free restored)',
    pg_temp.as_user(v_admin, format('SELECT public.remove_enrollment(%L, %L)', cB, v_part)), 'n=1');
  PERFORM pg_temp.expect('4h admin restores',
    pg_temp.as_user(v_admin, format('SELECT public.restore_enrollment(%L, %L)', cB, v_part)), 'n=1');
  IF (SELECT payment_status FROM public.enrollments WHERE user_id = v_part AND course_id = cB) <> 'free' THEN
    RAISE EXCEPTION '4i the free enrollment was not restored to free';
  END IF;
  RAISE NOTICE 'OK 4i free restored to free';

  -- Revoked instructor role ⇒ no rights (claims are set explicitly by as_user, independent of order)
  PERFORM set_config('request.jwt.claims', '', true);
  UPDATE public.profiles SET is_instructor = false WHERE id = v_ia;
  PERFORM pg_temp.expect('5a revoked instructor cannot remove',
    pg_temp.as_user(v_ia, format('SELECT public.remove_enrollment(%L, %L)', cA, v_part)), 'fel 42501%');

  -- ── Grants ────────────────────────────────────────────────────────────────
  IF has_function_privilege('anon', 'public.remove_enrollment(uuid,uuid)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.restore_enrollment(uuid,uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION '6a anon has execute on remove/restore_enrollment';
  END IF;
  RAISE NOTICE 'OK 6 grants';
END $$;

ROLLBACK;
