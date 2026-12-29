-- SQL test for bulk actions in the participant list (migration 20261212110000).
-- Runs locally against `supabase start` (never against production):
--   docker exec -i supabase_db_<project_id> psql -U postgres -v ON_ERROR_STOP=1 -X < supabase/tests/participant_bulk_actions.sql
-- Everything happens in a transaction that is rolled back. Every check prints "OK ..."
-- (NOTICE) or raises an error that stops the script.
--
-- People: admin, instructor A (course A), instructor B (course B), participants 1–4.
-- Course A: participant 1 paid, 2 free, 3 refunded, 4 invoiced. Cohort A has room for 4.

BEGIN;

INSERT INTO auth.users (id, email, instance_id, aud, role)
VALUES
  ('a1000000-0000-4000-8000-000000000001', 'admin@bulk.invalid', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated'),
  ('a1000000-0000-4000-8000-000000000002', 'ia@bulk.invalid',    '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated'),
  ('a1000000-0000-4000-8000-000000000003', 'ib@bulk.invalid',    '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated'),
  ('a1000000-0000-4000-8000-000000000011', 'p1@bulk.invalid',    '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated'),
  ('a1000000-0000-4000-8000-000000000012', 'p2@bulk.invalid',    '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated'),
  ('a1000000-0000-4000-8000-000000000013', 'p3@bulk.invalid',    '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated'),
  ('a1000000-0000-4000-8000-000000000014', 'p4@bulk.invalid',    '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated'),
  ('a1000000-0000-4000-8000-000000000015', 'p5@bulk.invalid',    '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated');

INSERT INTO public.profiles (id, email)
SELECT id, email FROM auth.users WHERE email LIKE '%@bulk.invalid'
ON CONFLICT (id) DO NOTHING;

UPDATE public.profiles SET is_admin = true      WHERE id = 'a1000000-0000-4000-8000-000000000001';
UPDATE public.profiles SET is_instructor = true WHERE id IN ('a1000000-0000-4000-8000-000000000002', 'a1000000-0000-4000-8000-000000000003');

INSERT INTO public.courses (id, title, slug, is_published, is_free) VALUES
  ('c1000000-0000-4000-8000-00000000000a', 'Bulk A', 'test-bulk-a', true, false),
  ('c1000000-0000-4000-8000-00000000000b', 'Bulk B', 'test-bulk-b', true, true);
INSERT INTO public.cohorts (id, course_id, name, start_date, is_default, max_participants) VALUES
  ('f1000000-0000-4000-8000-00000000000a', 'c1000000-0000-4000-8000-00000000000a', 'Omgång A', current_date, true, 4),
  ('f1000000-0000-4000-8000-00000000000b', 'c1000000-0000-4000-8000-00000000000b', 'Omgång B', current_date, true, NULL);
INSERT INTO public.course_instructors (course_id, user_id) VALUES
  ('c1000000-0000-4000-8000-00000000000a', 'a1000000-0000-4000-8000-000000000002'),
  ('c1000000-0000-4000-8000-00000000000b', 'a1000000-0000-4000-8000-000000000003');

INSERT INTO public.enrollments (user_id, course_id, cohort_id, payment_status) VALUES
  ('a1000000-0000-4000-8000-000000000011', 'c1000000-0000-4000-8000-00000000000a', 'f1000000-0000-4000-8000-00000000000a', 'paid'),
  ('a1000000-0000-4000-8000-000000000012', 'c1000000-0000-4000-8000-00000000000a', 'f1000000-0000-4000-8000-00000000000a', 'free'),
  ('a1000000-0000-4000-8000-000000000013', 'c1000000-0000-4000-8000-00000000000a', 'f1000000-0000-4000-8000-00000000000a', 'refunded'),
  ('a1000000-0000-4000-8000-000000000014', 'c1000000-0000-4000-8000-00000000000a', 'f1000000-0000-4000-8000-00000000000a', 'invoiced'),
  ('a1000000-0000-4000-8000-000000000011', 'c1000000-0000-4000-8000-00000000000b', 'f1000000-0000-4000-8000-00000000000b', 'free');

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

CREATE FUNCTION pg_temp.status_of(p_course uuid, p_user uuid) RETURNS text
LANGUAGE sql AS $$
  SELECT payment_status FROM public.enrollments WHERE course_id = p_course AND user_id = p_user;
$$;

DO $$
DECLARE
  v_admin uuid := 'a1000000-0000-4000-8000-000000000001';
  v_ia    uuid := 'a1000000-0000-4000-8000-000000000002';
  v_ib    uuid := 'a1000000-0000-4000-8000-000000000003';
  p1 uuid := 'a1000000-0000-4000-8000-000000000011';
  p2 uuid := 'a1000000-0000-4000-8000-000000000012';
  p3 uuid := 'a1000000-0000-4000-8000-000000000013';
  p4 uuid := 'a1000000-0000-4000-8000-000000000014';
  p5 uuid := 'a1000000-0000-4000-8000-000000000015';
  cA uuid := 'c1000000-0000-4000-8000-00000000000a';
  cB uuid := 'c1000000-0000-4000-8000-00000000000b';
  hA uuid := 'f1000000-0000-4000-8000-00000000000a';
  ids text;
BEGIN
  ids := format('ARRAY[%L, %L, %L, %L]::uuid[]', p1, p2, p3, p4);

  -- ── 1. Permissions ─────────────────────────────────────────────────────────
  PERFORM pg_temp.expect('1a participant cannot call remove_enrollments',
    pg_temp.as_user(p1, format('SELECT * FROM public.remove_enrollments(%L, %s)', cA, ids)), 'fel 42501%');
  PERFORM pg_temp.expect('1b instructor B cannot remove in course A',
    pg_temp.as_user(v_ib, format('SELECT * FROM public.remove_enrollments(%L, %s)', cA, ids)), 'fel 42501%');
  PERFORM pg_temp.expect('1c anon cannot call remove_enrollments',
    pg_temp.as_anon(format('SELECT * FROM public.remove_enrollments(%L, %s)', cA, ids)), 'fel 42501%');
  PERFORM pg_temp.expect('1d instructor B cannot restore in course A',
    pg_temp.as_user(v_ib, format('SELECT * FROM public.restore_enrollments(%L, %s)', cA, ids)), 'fel 42501%');
  PERFORM pg_temp.expect('1e nothing was changed by denied calls',
    pg_temp.status_of(cA, p1) || ',' || pg_temp.status_of(cA, p2), 'paid,free');

  -- ── 2. Remove several (instructor A, own course) ───────────────────────────
  PERFORM pg_temp.expect('2a instructor A removes three active (paid, free, invoiced)',
    pg_temp.as_user(v_ia, format('SELECT 1 FROM public.remove_enrollments(%L, %s) WHERE result = %L', cA, ids, 'removed')), 'n=3');
  PERFORM pg_temp.expect('2b refunded is not changed',
    pg_temp.status_of(cA, p3), 'refunded');
  PERFORM pg_temp.expect('2c status_before_removal is saved per participant',
    (SELECT string_agg(status_before_removal, ',' ORDER BY user_id) FROM public.enrollments
      WHERE course_id = cA AND payment_status = 'removed'), 'paid,free,invoiced');
  PERFORM pg_temp.expect('2d the same participant in course B is not touched',
    pg_temp.status_of(cB, p1), 'free');
  PERFORM pg_temp.expect('2e the second time: no active ones left',
    pg_temp.as_user(v_ia, format('SELECT 1 FROM public.remove_enrollments(%L, %s) WHERE result = %L', cA, ids, 'not_active')), 'n=4');
  PERFORM pg_temp.expect('2f duplicates give one row per participant',
    pg_temp.as_user(v_ia, format('SELECT 1 FROM public.remove_enrollments(%L, ARRAY[%L, %L]::uuid[])', cA, p1, p1)), 'n=1');
  PERFORM pg_temp.expect('2g unknown participant gives not_active',
    pg_temp.as_user(v_ia, format('SELECT 1 FROM public.remove_enrollments(%L, ARRAY[%L]::uuid[]) WHERE result = %L', cA, p5, 'not_active')), 'n=1');
  PERFORM pg_temp.expect('2h empty list gives no rows',
    pg_temp.as_user(v_ia, format('SELECT 1 FROM public.remove_enrollments(%L, ARRAY[]::uuid[])', cA)), 'n=0');
  PERFORM pg_temp.expect('2i more than 500 is denied',
    pg_temp.as_user(v_ia, format('SELECT 1 FROM public.remove_enrollments(%L, (SELECT array_agg(gen_random_uuid()) FROM generate_series(1, 501)))', cA)), 'fel 22023%');

  -- ── 3. Restore several, with a seat check ─────────────────────────────────
  -- The seat is taken by a new participant: 4 seats, p5 + three removed who want back ⇒ fits.
  INSERT INTO public.enrollments (user_id, course_id, cohort_id, payment_status) VALUES (p5, cA, hA, 'free');
  UPDATE public.cohorts SET max_participants = 3 WHERE id = hA;
  -- Now only two of three get a seat (p5 takes one). The order in the loop follows the uuid sort: p1, p2 fit, p4 does not.
  PERFORM pg_temp.expect('3a two are restored',
    pg_temp.as_user(v_ia, format('SELECT 1 FROM public.restore_enrollments(%L, %s) WHERE result = %L', cA, ids, 'restored')), 'n=2');
  PERFORM pg_temp.expect('3b status restored exactly',
    pg_temp.status_of(cA, p1) || ',' || pg_temp.status_of(cA, p2), 'paid,free');
  PERFORM pg_temp.expect('3c full cohort gives cohort_full and the row stays removed',
    pg_temp.status_of(cA, p4), 'removed');
  PERFORM pg_temp.expect('3d refunded is never restored',
    pg_temp.status_of(cA, p3), 'refunded');
  UPDATE public.cohorts SET max_participants = NULL WHERE id = hA;
  PERFORM pg_temp.expect('3e admin restores the last one',
    pg_temp.as_user(v_admin, format('SELECT 1 FROM public.restore_enrollments(%L, %s) WHERE result = %L', cA, ids, 'restored')), 'n=1');
  PERFORM pg_temp.expect('3f invoiced back as invoiced',
    pg_temp.status_of(cA, p4), 'invoiced');
  PERFORM pg_temp.expect('3g active ones give not_removed',
    pg_temp.as_user(v_admin, format('SELECT 1 FROM public.restore_enrollments(%L, %s) WHERE result = %L', cA, ids, 'not_removed')), 'n=4');

  -- ── 4. Revoked instructor ─────────────────────────────────────────────────
  UPDATE public.profiles SET is_instructor = false WHERE id = v_ia;
  PERFORM pg_temp.expect('4a revoked instructor is denied',
    pg_temp.as_user(v_ia, format('SELECT * FROM public.remove_enrollments(%L, %s)', cA, ids)), 'fel 42501%');

  -- ── 5. sent_by ────────────────────────────────────────────────────────────
  PERFORM pg_temp.expect('5a sent_emails has the column sent_by',
    (SELECT count(*)::text FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'sent_emails' AND column_name = 'sent_by'), '1');
END $$;

ROLLBACK;
