-- SQL test for an own course per instructor (migration 20261211150000).
-- Runs locally against `supabase start` (never against production):
--   docker exec -i supabase_db_<project_id> psql -U postgres -v ON_ERROR_STOP=1 -X < supabase/tests/instructor_own_course.sql
-- Everything happens in a transaction that is rolled back. as_user() gives 'n=<row count>' or
-- 'fel <SQLSTATE>: <text>'. RLS that hides rows gives n=0 (no error).
--
-- People: admin, instructors A and B, participants PA (in A's course) and PB (in B's course).
-- Courses: the original F (no instructor), copy A (instructor A) and copy B (instructor B),
-- both with source_course_id = F and the same title. Checks that today's per-course permissions
-- keep apart two instructors with a copy each, and that source_course_id/listed behave.

BEGIN;

INSERT INTO auth.users (id, email, instance_id, aud, role)
VALUES
  ('a0000000-0000-4000-8000-000000000001', 'admin@test.invalid', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated'),
  ('a0000000-0000-4000-8000-000000000002', 'instra@test.invalid', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated'),
  ('a0000000-0000-4000-8000-000000000003', 'instrb@test.invalid', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated'),
  ('a0000000-0000-4000-8000-000000000004', 'pa@test.invalid',     '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated'),
  ('a0000000-0000-4000-8000-000000000005', 'pb@test.invalid',     '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated');

INSERT INTO public.profiles (id, email)
SELECT id, email FROM auth.users WHERE email LIKE '%@test.invalid'
ON CONFLICT (id) DO NOTHING;

UPDATE public.profiles SET is_admin = true      WHERE id = 'a0000000-0000-4000-8000-000000000001';
UPDATE public.profiles SET is_instructor = true WHERE id IN ('a0000000-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000003');

INSERT INTO public.courses (id, title, slug, is_published, is_free, listed, source_course_id) VALUES
  ('c0000000-0000-4000-8000-0000000000f0', 'Samma titel', 'test-own-forlaga', true,  true, true,  NULL),
  ('c0000000-0000-4000-8000-00000000000a', 'Samma titel', 'test-own-kopia-a', false, true, false, 'c0000000-0000-4000-8000-0000000000f0'),
  ('c0000000-0000-4000-8000-00000000000b', 'Samma titel', 'test-own-kopia-b', true,  true, false, 'c0000000-0000-4000-8000-0000000000f0');
INSERT INTO public.course_instructors (course_id, user_id) VALUES
  ('c0000000-0000-4000-8000-00000000000a', 'a0000000-0000-4000-8000-000000000002'),
  ('c0000000-0000-4000-8000-00000000000b', 'a0000000-0000-4000-8000-000000000003');

INSERT INTO public.cohorts (id, course_id, name, start_date) VALUES
  ('d0000000-0000-4000-8000-00000000000a', 'c0000000-0000-4000-8000-00000000000a', 'A vår', '2027-01-10'),
  ('d0000000-0000-4000-8000-00000000000b', 'c0000000-0000-4000-8000-00000000000b', 'B vår', '2027-01-10');

INSERT INTO public.enrollments (user_id, course_id, cohort_id, payment_status) VALUES
  ('a0000000-0000-4000-8000-000000000004', 'c0000000-0000-4000-8000-00000000000a', 'd0000000-0000-4000-8000-00000000000a', 'free'),
  ('a0000000-0000-4000-8000-000000000005', 'c0000000-0000-4000-8000-00000000000b', 'd0000000-0000-4000-8000-00000000000b', 'free');

INSERT INTO public.reviews (course_id, display_name, review_text, status) VALUES
  ('c0000000-0000-4000-8000-00000000000a', 'Om A', 'x', 'pending'),
  ('c0000000-0000-4000-8000-00000000000b', 'Om B', 'x', 'pending');

CREATE FUNCTION pg_temp.as_user(p_uid uuid, p_sql text) RETURNS text
LANGUAGE plpgsql AS $$
DECLARE n int;
BEGIN
  PERFORM set_config('request.jwt.claims',
    CASE WHEN p_uid IS NULL THEN '' ELSE json_build_object('sub', p_uid, 'role', 'authenticated')::text END, true);
  IF p_uid IS NULL THEN SET LOCAL ROLE anon; ELSE SET LOCAL ROLE authenticated; END IF;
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
  v_a     uuid := 'a0000000-0000-4000-8000-000000000002';
  v_b     uuid := 'a0000000-0000-4000-8000-000000000003';
  c_f     text := 'c0000000-0000-4000-8000-0000000000f0';
  c_a     text := 'c0000000-0000-4000-8000-00000000000a';
  c_b     text := 'c0000000-0000-4000-8000-00000000000b';
BEGIN
  -- ── Isolation between two copies of the same original ──
  PERFORM pg_temp.expect('1a A sees only the enrollment in its own copy',
    pg_temp.as_user(v_a, 'SELECT 1 FROM public.enrollments'), 'n=1');
  PERFORM pg_temp.expect('1b A does not see B''s enrollment',
    pg_temp.as_user(v_a, format('SELECT 1 FROM public.enrollments WHERE course_id = %L', c_b)), 'n=0');
  PERFORM pg_temp.expect('1c A does not get B''s participant list',
    pg_temp.as_user(v_a, format('SELECT * FROM public.get_my_participants(%L)', c_b)), 'fel 42501%');
  PERFORM pg_temp.expect('1d A gets its own participant list',
    pg_temp.as_user(v_a, format('SELECT * FROM public.get_my_participants(%L)', c_a)), 'n=1');
  PERFORM pg_temp.expect('1e A sees only the review in its own copy',
    pg_temp.as_user(v_a, 'SELECT 1 FROM public.reviews WHERE course_id IS NOT NULL'), 'n=1');
  PERFORM pg_temp.expect('1f B does not see A''s unpublished copy',
    pg_temp.as_user(v_b, format('SELECT 1 FROM public.courses WHERE id = %L', c_a)), 'n=0');
  PERFORM pg_temp.expect('1g A cannot change B''s copy',
    pg_temp.as_user(v_a, format('UPDATE public.courses SET title = %L WHERE id = %L', 'x', c_b)), 'n=0');

  -- ── listed ──
  PERFORM pg_temp.expect('2a anon reaches a published but unlisted course via slug',
    pg_temp.as_user(NULL, 'SELECT 1 FROM public.courses WHERE slug = ''test-own-kopia-b'' AND is_published'), 'n=1');
  PERFORM pg_temp.expect('2b the catalogue query (listed) does not show it',
    pg_temp.as_user(NULL, 'SELECT 1 FROM public.courses WHERE slug = ''test-own-kopia-b'' AND is_published AND listed'), 'n=0');
  PERFORM pg_temp.expect('2c the instructor may list their own course',
    pg_temp.as_user(v_a, format('UPDATE public.courses SET listed = true WHERE id = %L', c_a)), 'n=1');

  -- ── source_course_id ──
  PERFORM pg_temp.expect('3a A duplicates an own course with source = own course',
    pg_temp.as_user(v_a, format(
      'INSERT INTO public.courses (title, slug, is_published, source_course_id) VALUES (''Ny'', ''test-own-ny-a'', false, %L)', c_a)),
    'n=1');
  PERFORM pg_temp.expect('3b the creator trigger linked A to the duplicate',
    pg_temp.as_user(v_a, 'SELECT 1 FROM public.courses WHERE slug = ''test-own-ny-a'''), 'n=1');
  PERFORM pg_temp.expect('3c A cannot point to B''s course as the source',
    pg_temp.as_user(v_a, format(
      'INSERT INTO public.courses (title, slug, is_published, source_course_id) VALUES (''Ny'', ''test-own-ny-a2'', false, %L)', c_b)),
    'fel 42501%');
  PERFORM pg_temp.expect('3d A cannot point to the original (not linked)',
    pg_temp.as_user(v_a, format(
      'INSERT INTO public.courses (title, slug, is_published, source_course_id) VALUES (''Ny'', ''test-own-ny-a3'', false, %L)', c_f)),
    'fel 42501%');
  PERFORM pg_temp.expect('3e A cannot change the source on an own course',
    pg_temp.as_user(v_a, format('UPDATE public.courses SET source_course_id = NULL WHERE id = %L', c_a)), 'fel 42501%');
  PERFORM pg_temp.expect('3f admin can change the source',
    pg_temp.as_user(v_admin, format('UPDATE public.courses SET source_course_id = NULL WHERE id = %L', c_a)), 'n=1');
END $$;

ROLLBACK;
