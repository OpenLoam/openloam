-- SQL test for the instructor role's RLS and functions (migration 20261127110000).
-- Runs locally against `supabase start` (never against production):
--   docker exec -i supabase_db_<project_id> psql -U postgres -v ON_ERROR_STOP=1 -X < supabase/tests/utbildarroll_rls.sql
-- Everything happens in a transaction that is rolled back. Every check prints "OK ..."
-- (NOTICE) or raises an error that stops the script.
--
-- Roles as in PostgREST: `SET LOCAL ROLE authenticated` + JWT claims with sub, so that
-- RLS really applies. as_user() gives 'n=<row count>' or 'fel <SQLSTATE>: <text>'.
-- Note: RLS that hides rows gives no error (n=0), while protective triggers/WITH CHECK give 42501.
--
-- People: admin, instructor A, instructor B, participant, participant 2.
-- Courses:  cA (only A), cB (only B), cS (shared A+B), cP (published, B), all drafts except cP.

BEGIN;

-- ── Setup (as postgres, without uid ⇒ the creator trigger does nothing) ────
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

INSERT INTO public.courses (id, title, slug, is_published) VALUES
  ('c0000000-0000-4000-8000-00000000000a', 'Kurs A',      'test-kurs-a', false),
  ('c0000000-0000-4000-8000-00000000000b', 'Kurs B',      'test-kurs-b', false),
  ('c0000000-0000-4000-8000-00000000000c', 'Delad kurs',  'test-kurs-delad', false),
  ('c0000000-0000-4000-8000-00000000000d', 'Publik kurs', 'test-kurs-publik', true);

INSERT INTO public.course_instructors (course_id, user_id) VALUES
  ('c0000000-0000-4000-8000-00000000000a', 'a0000000-0000-4000-8000-000000000002'),
  ('c0000000-0000-4000-8000-00000000000b', 'a0000000-0000-4000-8000-000000000003'),
  ('c0000000-0000-4000-8000-00000000000c', 'a0000000-0000-4000-8000-000000000002'),
  ('c0000000-0000-4000-8000-00000000000c', 'a0000000-0000-4000-8000-000000000003'),
  ('c0000000-0000-4000-8000-00000000000d', 'a0000000-0000-4000-8000-000000000003');

-- One module + one lesson per course (m/l + letter)
INSERT INTO public.modules (id, course_id, title) VALUES
  ('d0000000-0000-4000-8000-00000000000a', 'c0000000-0000-4000-8000-00000000000a', 'Modul A'),
  ('d0000000-0000-4000-8000-00000000000b', 'c0000000-0000-4000-8000-00000000000b', 'Modul B'),
  ('d0000000-0000-4000-8000-00000000000c', 'c0000000-0000-4000-8000-00000000000c', 'Modul S'),
  ('d0000000-0000-4000-8000-00000000000d', 'c0000000-0000-4000-8000-00000000000d', 'Modul P');
INSERT INTO public.lessons (id, module_id, title) VALUES
  ('e0000000-0000-4000-8000-00000000000a', 'd0000000-0000-4000-8000-00000000000a', 'Lektion A'),
  ('e0000000-0000-4000-8000-00000000000b', 'd0000000-0000-4000-8000-00000000000b', 'Lektion B'),
  ('e0000000-0000-4000-8000-00000000000c', 'd0000000-0000-4000-8000-00000000000c', 'Lektion S'),
  ('e0000000-0000-4000-8000-00000000000d', 'd0000000-0000-4000-8000-00000000000d', 'Lektion P');

INSERT INTO public.cohorts (id, course_id, name, start_date) VALUES
  ('f0000000-0000-4000-8000-00000000000a', 'c0000000-0000-4000-8000-00000000000a', 'Kohort A', '2026-01-01'),
  ('f0000000-0000-4000-8000-00000000000b', 'c0000000-0000-4000-8000-00000000000b', 'Kohort B', '2026-01-01'),
  ('f0000000-0000-4000-8000-00000000000c', 'c0000000-0000-4000-8000-00000000000c', 'Kohort S', '2026-01-01'),
  ('f0000000-0000-4000-8000-00000000000d', 'c0000000-0000-4000-8000-00000000000d', 'Kohort P', '2026-01-01');
INSERT INTO public.course_resources (id, course_id, title, url) VALUES
  ('90000000-0000-4000-8000-00000000000a', 'c0000000-0000-4000-8000-00000000000a', 'Resurs A', 'https://example.com/a'),
  ('90000000-0000-4000-8000-00000000000b', 'c0000000-0000-4000-8000-00000000000b', 'Resurs B', 'https://example.com/b');

-- Participants: part (4) in all four courses, part2 (5) in B and the shared one
INSERT INTO public.enrollments (user_id, course_id, cohort_id, payment_status) VALUES
  ('a0000000-0000-4000-8000-000000000004', 'c0000000-0000-4000-8000-00000000000a', 'f0000000-0000-4000-8000-00000000000a', 'free'),
  ('a0000000-0000-4000-8000-000000000004', 'c0000000-0000-4000-8000-00000000000b', 'f0000000-0000-4000-8000-00000000000b', 'free'),
  ('a0000000-0000-4000-8000-000000000004', 'c0000000-0000-4000-8000-00000000000c', 'f0000000-0000-4000-8000-00000000000c', 'free'),
  ('a0000000-0000-4000-8000-000000000004', 'c0000000-0000-4000-8000-00000000000d', 'f0000000-0000-4000-8000-00000000000d', 'free'),
  ('a0000000-0000-4000-8000-000000000005', 'c0000000-0000-4000-8000-00000000000b', 'f0000000-0000-4000-8000-00000000000b', 'free'),
  ('a0000000-0000-4000-8000-000000000005', 'c0000000-0000-4000-8000-00000000000c', 'f0000000-0000-4000-8000-00000000000c', 'free');

INSERT INTO public.lesson_progress (user_id, lesson_id) VALUES
  ('a0000000-0000-4000-8000-000000000004', 'e0000000-0000-4000-8000-00000000000a'),
  ('a0000000-0000-4000-8000-000000000004', 'e0000000-0000-4000-8000-00000000000b'),
  ('a0000000-0000-4000-8000-000000000004', 'e0000000-0000-4000-8000-00000000000c'),
  ('a0000000-0000-4000-8000-000000000005', 'e0000000-0000-4000-8000-00000000000b');

-- Reflections (id 7…): A should see rA1 + rS1 (admin visible), B should see rB1 + rB2 + rS1.
INSERT INTO public.reflections (id, lesson_id, user_id, response_text, visibility) VALUES
  ('70000000-0000-4000-8000-0000000000a1', 'e0000000-0000-4000-8000-00000000000a', 'a0000000-0000-4000-8000-000000000004', 'A-svar deltagare',  'admin'),
  ('70000000-0000-4000-8000-0000000000a2', 'e0000000-0000-4000-8000-00000000000a', 'a0000000-0000-4000-8000-000000000005', 'A-svar privat',     'private'),
  ('70000000-0000-4000-8000-0000000000b1', 'e0000000-0000-4000-8000-00000000000b', 'a0000000-0000-4000-8000-000000000004', 'B-svar deltagare',  'admin'),
  ('70000000-0000-4000-8000-0000000000b2', 'e0000000-0000-4000-8000-00000000000b', 'a0000000-0000-4000-8000-000000000005', 'B-svar deltagare2', 'admin'),
  ('70000000-0000-4000-8000-0000000000c1', 'e0000000-0000-4000-8000-00000000000c', 'a0000000-0000-4000-8000-000000000004', 'S-svar deltagare',  'admin'),
  ('70000000-0000-4000-8000-0000000000c2', 'e0000000-0000-4000-8000-00000000000c', 'a0000000-0000-4000-8000-000000000005', 'S-svar privat',     'private');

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
  v_a     uuid := 'a0000000-0000-4000-8000-000000000002';
  v_b     uuid := 'a0000000-0000-4000-8000-000000000003';
  v_part  uuid := 'a0000000-0000-4000-8000-000000000004';
  v_part2 uuid := 'a0000000-0000-4000-8000-000000000005';
  cA uuid := 'c0000000-0000-4000-8000-00000000000a';
  cB uuid := 'c0000000-0000-4000-8000-00000000000b';
  cS uuid := 'c0000000-0000-4000-8000-00000000000c';
  cP uuid := 'c0000000-0000-4000-8000-00000000000d';
  mA uuid := 'd0000000-0000-4000-8000-00000000000a';
  mB uuid := 'd0000000-0000-4000-8000-00000000000b';
  lA uuid := 'e0000000-0000-4000-8000-00000000000a';
  lB uuid := 'e0000000-0000-4000-8000-00000000000b';
  courses3 text := format('(%L, %L, %L)', cA, cB, cS);
  r text; n int;
BEGIN
  -- ── 1. Instructor A cannot read, change or delete B's drafts ──────────────
  PERFORM pg_temp.expect('1a A does not see B''s drafts, sees A and shared',
    pg_temp.as_user(v_a, format('SELECT 1 FROM public.courses WHERE id IN %s', courses3)), 'n=2');
  PERFORM pg_temp.expect('1b A cannot change B''s course',
    pg_temp.as_user(v_a, format('UPDATE public.courses SET title = ''Kapad'' WHERE id = %L', cB)), 'n=0');
  PERFORM pg_temp.expect('1c A cannot delete B''s course',
    pg_temp.as_user(v_a, format('DELETE FROM public.courses WHERE id = %L', cB)), 'n=0');
  PERFORM pg_temp.expect('1d A does not see B''s modules',
    pg_temp.as_user(v_a, format('SELECT 1 FROM public.modules WHERE id = %L', mB)), 'n=0');
  PERFORM pg_temp.expect('1e A cannot change B''s module',
    pg_temp.as_user(v_a, format('UPDATE public.modules SET title = ''Kapad'' WHERE id = %L', mB)), 'n=0');
  PERFORM pg_temp.expect('1f A cannot delete B''s module',
    pg_temp.as_user(v_a, format('DELETE FROM public.modules WHERE id = %L', mB)), 'n=0');
  PERFORM pg_temp.expect('1g A does not see B''s lessons',
    pg_temp.as_user(v_a, format('SELECT 1 FROM public.lessons WHERE id = %L', lB)), 'n=0');
  PERFORM pg_temp.expect('1h A cannot change B''s lesson',
    pg_temp.as_user(v_a, format('UPDATE public.lessons SET title = ''Kapad'' WHERE id = %L', lB)), 'n=0');
  PERFORM pg_temp.expect('1i A cannot delete B''s lesson',
    pg_temp.as_user(v_a, format('DELETE FROM public.lessons WHERE id = %L', lB)), 'n=0');
  PERFORM pg_temp.expect('1j A cannot create a module in B''s course',
    pg_temp.as_user(v_a, format('INSERT INTO public.modules (course_id, title) VALUES (%L, ''X'')', cB)), 'fel 42501%');
  PERFORM pg_temp.expect('1k A cannot create a lesson in B''s module',
    pg_temp.as_user(v_a, format('INSERT INTO public.lessons (module_id, title) VALUES (%L, ''X'')', mB)), 'fel 42501%');
  PERFORM pg_temp.expect('1l A cannot move an own lesson to B''s module (WITH CHECK)',
    pg_temp.as_user(v_a, format('UPDATE public.lessons SET module_id = %L WHERE id = %L', mB, lA)), 'fel 42501%');
  PERFORM pg_temp.expect('1m A cannot move an own module to B''s course (WITH CHECK)',
    pg_temp.as_user(v_a, format('UPDATE public.modules SET course_id = %L WHERE id = %L', cB, mA)), 'fel 42501%');
  PERFORM pg_temp.expect('1n A does not see/change/create B''s resources and cohorts',
    pg_temp.as_user(v_a, 'SELECT 1 FROM public.course_resources WHERE title = ''Resurs B'''), 'n=0');
  PERFORM pg_temp.expect('1o A cannot add a resource to B''s course',
    pg_temp.as_user(v_a, format('INSERT INTO public.course_resources (course_id, title, url) VALUES (%L, ''X'', ''https://x.invalid'')', cB)), 'fel 42501%');
  PERFORM pg_temp.expect('1p A cannot change B''s cohort',
    pg_temp.as_user(v_a, format('UPDATE public.cohorts SET name = ''Kapad'' WHERE course_id = %L', cB)), 'n=0');
  PERFORM pg_temp.expect('1q A cannot delete B''s resource',
    pg_temp.as_user(v_a, format('DELETE FROM public.course_resources WHERE course_id = %L', cB)), 'n=0');

  -- ── 2. A cannot delete their own course, but can work in it ───────────────
  PERFORM pg_temp.expect('2a A cannot delete an own course',
    pg_temp.as_user(v_a, format('DELETE FROM public.courses WHERE id = %L', cA)), 'n=0');
  PERFORM pg_temp.expect('2b A can change an own course',
    pg_temp.as_user(v_a, format('UPDATE public.courses SET title = ''A ändrad'' WHERE id = %L', cA)), 'n=1');
  -- (one statement per row: a lesson cannot be created in the same statement as its module, the policy does not see the module then)
  PERFORM pg_temp.expect('2c A can create a module in an own course',
    pg_temp.as_user(v_a, format($q$INSERT INTO public.modules (id, course_id, title) VALUES ('d0000000-0000-4000-8000-0000000000a9', %L, 'Ny modul')$q$, cA)), 'n=1');
  PERFORM pg_temp.expect('2c2 A can create a lesson in an own module',
    pg_temp.as_user(v_a, $q$INSERT INTO public.lessons (module_id, title) VALUES ('d0000000-0000-4000-8000-0000000000a9', 'Ny lektion')$q$), 'n=1');
  PERFORM pg_temp.expect('2c3 A can create a resource and cohort in an own course',
    pg_temp.as_user(v_a, format($q$INSERT INTO public.course_resources (course_id, title, url) VALUES (%1$L, 'R', 'https://x.invalid')$q$, cA)), 'n=1');
  PERFORM pg_temp.expect('2c4 A can create a cohort in an own course',
    pg_temp.as_user(v_a, format($q$INSERT INTO public.cohorts (course_id, name, start_date) VALUES (%1$L, 'K', '2026-02-01')$q$, cA)), 'n=1');
  PERFORM pg_temp.expect('2d A can change an own lesson',
    pg_temp.as_user(v_a, $q$UPDATE public.lessons SET title = 'Omdöpt' WHERE module_id = 'd0000000-0000-4000-8000-0000000000a9'$q$), 'n=1');
  PERFORM pg_temp.expect('2d2 A can change an own resource and cohort',
    pg_temp.as_user(v_a, format($q$UPDATE public.course_resources SET title = 'R2' WHERE title = 'R' AND course_id = %L$q$, cA)), 'n=1');
  PERFORM pg_temp.expect('2d3 A can delete an own resource, cohort, lesson and module',
    pg_temp.as_user(v_a, format($q$DELETE FROM public.course_resources WHERE title = 'R2' AND course_id = %L$q$, cA)), 'n=1');
  PERFORM pg_temp.expect('2d4 A raderar kohort',
    pg_temp.as_user(v_a, format($q$DELETE FROM public.cohorts WHERE name = 'K' AND course_id = %L$q$, cA)), 'n=1');
  PERFORM pg_temp.expect('2d5 A raderar lektion',
    pg_temp.as_user(v_a, $q$DELETE FROM public.lessons WHERE module_id = 'd0000000-0000-4000-8000-0000000000a9'$q$), 'n=1');
  PERFORM pg_temp.expect('2d6 A raderar modul',
    pg_temp.as_user(v_a, $q$DELETE FROM public.modules WHERE id = 'd0000000-0000-4000-8000-0000000000a9'$q$), 'n=1');
  PERFORM pg_temp.expect('2e A can publish an own course (UPDATE)',
    pg_temp.as_user(v_a, format('UPDATE public.courses SET is_published = true WHERE id = %L', cA)), 'n=1');
  UPDATE public.courses SET is_published = false WHERE id = 'c0000000-0000-4000-8000-00000000000a';

  -- ── 3. Shared course: both see and can change ─────────────────────────────
  PERFORM pg_temp.expect('3a A sees the shared course',
    pg_temp.as_user(v_a, format('SELECT 1 FROM public.courses WHERE id = %L', cS)), 'n=1');
  PERFORM pg_temp.expect('3b B sees the shared course (draft)',
    pg_temp.as_user(v_b, format('SELECT 1 FROM public.courses WHERE id = %L', cS)), 'n=1');
  PERFORM pg_temp.expect('3c A changes the shared course',
    pg_temp.as_user(v_a, format('UPDATE public.courses SET title = ''Delad A'' WHERE id = %L', cS)), 'n=1');
  PERFORM pg_temp.expect('3d B changes the shared course',
    pg_temp.as_user(v_b, format('UPDATE public.courses SET title = ''Delad B'' WHERE id = %L', cS)), 'n=1');
  PERFORM pg_temp.expect('3e B does not see A''s draft',
    pg_temp.as_user(v_b, format('SELECT 1 FROM public.courses WHERE id = %L', cA)), 'n=0');

  -- ── 4. Participant data: A sees their courses, not B's, and never private ─
  PERFORM pg_temp.expect('4a A sees enrollments in cA and cS (3), not cB/cP',
    pg_temp.as_user(v_a, 'SELECT 1 FROM public.enrollments'), 'n=3');
  PERFORM pg_temp.expect('4b A sees no enrollments in B''s course',
    pg_temp.as_user(v_a, format('SELECT 1 FROM public.enrollments WHERE course_id = %L', cB)), 'n=0');
  PERFORM pg_temp.expect('4c A sees progress in cA and cS (2), not B''s',
    pg_temp.as_user(v_a, 'SELECT 1 FROM public.lesson_progress'), 'n=2');
  PERFORM pg_temp.expect('4d B sees enrollments in cB (2), cS (2) and cP (1)',
    pg_temp.as_user(v_b, 'SELECT 1 FROM public.enrollments'), 'n=5');
  PERFORM pg_temp.expect('4e A cannot write enrollments or progress for others',
    pg_temp.as_user(v_a, format('DELETE FROM public.enrollments WHERE course_id = %L', cA)), 'n=0');
  PERFORM pg_temp.expect('4f A cannot change progress',
    pg_temp.as_user(v_a, 'DELETE FROM public.lesson_progress'), 'n=0');
  -- reflektioner via RPC
  PERFORM pg_temp.expect('4g A sees admin reflections in their courses (rA1 + rC1), not private or B''s',
    pg_temp.as_user(v_a, format('SELECT 1 FROM public.get_all_reflections_for_admin(%L)', v_a)), 'n=2');
  PERFORM pg_temp.expect('4h B sees rB1 + rB2 + rC1',
    pg_temp.as_user(v_b, format('SELECT 1 FROM public.get_all_reflections_for_admin(%L)', v_b)), 'n=3');
  PERFORM pg_temp.expect('4i A''s reflection list contains no private and nothing of B''s',
    pg_temp.as_user(v_a, format($q$SELECT 1 FROM public.get_all_reflections_for_admin(%L) WHERE visibility <> 'admin' OR response_text = '' OR lesson_id = %L$q$, v_a, lB)), 'n=0');
  PERFORM pg_temp.expect('4j A sees the participant''s admin reflection on lesson A, but not the private one',
    pg_temp.as_user(v_a, format('SELECT 1 FROM public.get_reflections_for_lesson(%L, %L)', lA, v_a)), 'n=1');
  PERFORM pg_temp.expect('4k A sees nothing on B''s lesson (passing B''s id as a parameter does not help)',
    pg_temp.as_user(v_a, format('SELECT 1 FROM public.get_reflections_for_lesson(%L, %L)', lB, v_b)), 'n=0');
  PERFORM pg_temp.expect('4l A cannot read reflections directly',
    pg_temp.as_user(v_a, 'SELECT 1 FROM public.reflections'), 'n=0');
  PERFORM pg_temp.expect('4m admin sees all 6 via the RPC (private masked but included)',
    pg_temp.as_user(v_admin, format('SELECT 1 FROM public.get_all_reflections_for_admin(%L)', v_admin)), 'n=6');
  PERFORM pg_temp.expect('4n admin: private is masked in get_all_reflections_for_admin',
    pg_temp.as_user(v_admin, format($q$SELECT 1 FROM public.get_all_reflections_for_admin(%L) WHERE visibility = 'private' AND response_text <> ''$q$, v_admin)), 'n=0');
  PERFORM pg_temp.expect('4o participant is denied get_all_reflections_for_admin',
    pg_temp.as_user(v_part, format('SELECT 1 FROM public.get_all_reflections_for_admin(%L)', v_part)), 'fel 42501%');
  PERFORM pg_temp.expect('4p participant sees no other people''s reflections (only public)',
    pg_temp.as_user(v_part, format('SELECT 1 FROM public.get_reflections_for_lesson(%L, %L)', lA, v_part)), 'n=0');
  PERFORM pg_temp.expect('4q anon is denied get_all_reflections_for_admin',
    pg_temp.as_anon(format('SELECT 1 FROM public.get_all_reflections_for_admin(%L)', v_a)), 'fel 42501%');

  -- ── 5. get_my_participants ────────────────────────────────────────────────
  PERFORM pg_temp.expect('5a A gets cA''s participants (1)',
    pg_temp.as_user(v_a, format('SELECT 1 FROM public.get_my_participants(%L)', cA)), 'n=1');
  PERFORM pg_temp.expect('5b A gets cS''s participants (2)',
    pg_temp.as_user(v_a, format('SELECT 1 FROM public.get_my_participants(%L)', cS)), 'n=2');
  PERFORM pg_temp.expect('5c A is denied B''s participants',
    pg_temp.as_user(v_a, format('SELECT 1 FROM public.get_my_participants(%L)', cB)), 'fel 42501%');
  PERFORM pg_temp.expect('5d admin gets any course',
    pg_temp.as_user(v_admin, format('SELECT 1 FROM public.get_my_participants(%L)', cB)), 'n=2');
  PERFORM pg_temp.expect('5e participant is denied',
    pg_temp.as_user(v_part, format('SELECT 1 FROM public.get_my_participants(%L)', cA)), 'fel 42501%');
  PERFORM pg_temp.expect('5f anon is denied (no execute)',
    pg_temp.as_anon(format('SELECT 1 FROM public.get_my_participants(%L)', cA)), 'fel 42501%');
  PERFORM pg_temp.expect('5g the response has name/email',
    pg_temp.as_user(v_a, format($q$SELECT 1 FROM public.get_my_participants(%L) WHERE email = 'deltagare@test.invalid'$q$, cA)), 'n=1');
  PERFORM pg_temp.expect('5h A cannot read profiles directly (no policy for instructors)',
    pg_temp.as_user(v_a, format('SELECT 1 FROM public.profiles WHERE id = %L', v_part)), 'n=0');

  -- ── 6. Reflektionskommentarer ─────────────────────────────────────────────
  PERFORM pg_temp.expect('6a A kommenterar deltagarens admin-reflektion i cA',
    pg_temp.as_user(v_a, format($q$INSERT INTO public.reflection_comments (reflection_id, user_id, content) VALUES ('70000000-0000-4000-8000-0000000000a1', %L, 'Bra!')$q$, v_a)), 'n=1');
  PERFORM pg_temp.expect('6b A cannot comment on B''s reflection',
    pg_temp.as_user(v_a, format($q$INSERT INTO public.reflection_comments (reflection_id, user_id, content) VALUES ('70000000-0000-4000-8000-0000000000b1', %L, 'Nej')$q$, v_a)), 'fel 42501%');
  PERFORM pg_temp.expect('6c A cannot comment on a private reflection in an own course',
    pg_temp.as_user(v_a, format($q$INSERT INTO public.reflection_comments (reflection_id, user_id, content) VALUES ('70000000-0000-4000-8000-0000000000a2', %L, 'Nej')$q$, v_a)), 'fel 42501%');
  PERFORM pg_temp.expect('6d A cannot comment in someone else''s name',
    pg_temp.as_user(v_a, format($q$INSERT INTO public.reflection_comments (reflection_id, user_id, content) VALUES ('70000000-0000-4000-8000-0000000000a1', %L, 'Nej')$q$, v_b)), 'fel 42501%');
  PERFORM pg_temp.expect('6e A reads the comment',
    pg_temp.as_user(v_a, 'SELECT 1 FROM public.reflection_comments'), 'n=1');
  PERFORM pg_temp.expect('6f B (not on cA) does not see it',
    pg_temp.as_user(v_b, 'SELECT 1 FROM public.reflection_comments'), 'n=0');
  PERFORM pg_temp.expect('6g the reflection''s owner sees the comment',
    pg_temp.as_user(v_part, 'SELECT 1 FROM public.reflection_comments'), 'n=1');
  PERFORM pg_temp.expect('6h participant 2 does not see it',
    pg_temp.as_user(v_part2, 'SELECT 1 FROM public.reflection_comments'), 'n=0');
  PERFORM pg_temp.expect('6i participant cannot comment on other people''s reflections (unchanged)',
    pg_temp.as_user(v_part2, format($q$INSERT INTO public.reflection_comments (reflection_id, user_id, content) VALUES ('70000000-0000-4000-8000-0000000000a1', %L, 'Hej')$q$, v_part2)), 'fel 42501%');
  PERFORM pg_temp.expect('6j A can delete their own comment',
    pg_temp.as_user(v_a, 'DELETE FROM public.reflection_comments'), 'n=1');

  -- ── 7. Price, Discord and instructor links ───────────────────────────────
  PERFORM pg_temp.expect('7a A cannot change the price',
    pg_temp.as_user(v_a, format('UPDATE public.courses SET price_cents = 100 WHERE id = %L', cA)), 'fel 42501%');
  PERFORM pg_temp.expect('7b A cannot change is_free',
    pg_temp.as_user(v_a, format('UPDATE public.courses SET is_free = false WHERE id = %L', cA)), 'fel 42501%');
  PERFORM pg_temp.expect('7c A cannot set the Discord category',
    pg_temp.as_user(v_a, format('UPDATE public.courses SET discord_category_id = ''x'' WHERE id = %L', cA)), 'fel 42501%');
  PERFORM pg_temp.expect('7d A cannot add themselves to B''s course',
    pg_temp.as_user(v_a, format('INSERT INTO public.course_instructors (course_id, user_id) VALUES (%L, %L)', cB, v_a)), 'fel 42501%');
  PERFORM pg_temp.expect('7e A cannot add B to their course',
    pg_temp.as_user(v_a, format('INSERT INTO public.course_instructors (course_id, user_id) VALUES (%L, %L)', cA, v_b)), 'fel 42501%');
  PERFORM pg_temp.expect('7f A cannot remove links',
    pg_temp.as_user(v_a, 'DELETE FROM public.course_instructors'), 'n=0');
  PERFORM pg_temp.expect('7g A cannot change their own role',
    pg_temp.as_user(v_a, format('UPDATE public.profiles SET is_instructor = true WHERE id = %L', v_a)), 'fel 42501%');
  PERFORM pg_temp.expect('7h A cannot reach coupons/payments',
    pg_temp.as_user(v_a, 'SELECT 1 FROM public.payments'), 'n=0');
  PERFORM pg_temp.expect('7i A cannot write coupons',
    pg_temp.as_user(v_a, 'INSERT INTO public.coupons (code, discount_type, discount_value) VALUES (''X'', ''percent'', 10)'), 'fel %');
  PERFORM pg_temp.expect('7j admin may still change the price',
    pg_temp.as_user(v_admin, format('UPDATE public.courses SET price_cents = 100, is_free = false WHERE id = %L', cA)), 'n=1');
  UPDATE public.courses SET price_cents = 0, is_free = true WHERE id = cA;

  -- ── 7b. Discord columns on modules and lessons ───────────────────────────
  PERFORM pg_temp.expect('7k A cannot set modules.discord_role_id',
    pg_temp.as_user(v_a, format('UPDATE public.modules SET discord_role_id = ''123'' WHERE id = %L', mA)), 'fel 42501%');
  PERFORM pg_temp.expect('7l A cannot set modules.discord_role_name',
    pg_temp.as_user(v_a, format('UPDATE public.modules SET discord_role_name = ''x'' WHERE id = %L', mA)), 'fel 42501%');
  PERFORM pg_temp.expect('7m A cannot set modules.discord_forum_channel_id',
    pg_temp.as_user(v_a, format('UPDATE public.modules SET discord_forum_channel_id = ''x'' WHERE id = %L', mA)), 'fel 42501%');
  PERFORM pg_temp.expect('7n A cannot set lessons.discord_thread_id',
    pg_temp.as_user(v_a, format('UPDATE public.lessons SET discord_thread_id = ''x'' WHERE id = %L', lA)), 'fel 42501%');
  PERFORM pg_temp.expect('7o A cannot set lessons.discord_thread_enabled',
    pg_temp.as_user(v_a, format('UPDATE public.lessons SET discord_thread_enabled = true WHERE id = %L', lA)), 'fel 42501%');
  PERFORM pg_temp.expect('7p A can still change the module''s title',
    pg_temp.as_user(v_a, format('UPDATE public.modules SET title = ''Ny titel'' WHERE id = %L', mA)), 'n=1');
  PERFORM pg_temp.expect('7q INSERT of a module with a Discord id is allowed but forced to NULL',
    pg_temp.as_user(v_a, format($q$INSERT INTO public.modules (id, course_id, title, discord_role_id, discord_role_name, discord_forum_channel_id) VALUES ('d0000000-0000-4000-8000-0000000000b1', %L, 'M', 'r', 'n', 'c')$q$, cA)), 'n=1');
  PERFORM pg_temp.expect('7r INSERT of a lesson with a Discord id is allowed but forced to NULL/false',
    pg_temp.as_user(v_a, $q$INSERT INTO public.lessons (id, module_id, title, discord_thread_id, discord_thread_enabled) VALUES ('e0000000-0000-4000-8000-0000000000b1', 'd0000000-0000-4000-8000-0000000000b1', 'L', 't', true)$q$), 'n=1');
  IF NOT EXISTS (SELECT 1 FROM public.modules WHERE id = 'd0000000-0000-4000-8000-0000000000b1'
                 AND discord_role_id IS NULL AND discord_role_name IS NULL AND discord_forum_channel_id IS NULL)
     OR NOT EXISTS (SELECT 1 FROM public.lessons WHERE id = 'e0000000-0000-4000-8000-0000000000b1'
                 AND discord_thread_id IS NULL AND NOT discord_thread_enabled) THEN
    RAISE EXCEPTION '7s the Discord columns were not forced to defaults on INSERT';
  END IF;
  RAISE NOTICE 'OK 7s INSERT gav NULL/false';
  PERFORM pg_temp.expect('7t admin can write Discord columns on module and lesson',
    pg_temp.as_user(v_admin, $q$WITH m AS (UPDATE public.modules SET discord_role_id = 'r1', discord_role_name = 'n1', discord_forum_channel_id = 'c1' WHERE id = 'd0000000-0000-4000-8000-0000000000b1' RETURNING 1),
      l AS (UPDATE public.lessons SET discord_thread_id = 't1', discord_thread_enabled = true WHERE id = 'e0000000-0000-4000-8000-0000000000b1' RETURNING 1) SELECT 1 FROM m, l$q$), 'n=1');
  -- service role (uid NULL): like discord-sync-structure and "Rensa Discord-koppling"
  PERFORM set_config('request.jwt.claims', '', true);
  UPDATE public.modules SET discord_role_id = NULL, discord_role_name = NULL, discord_forum_channel_id = NULL WHERE id = 'd0000000-0000-4000-8000-0000000000b1';
  UPDATE public.lessons SET discord_thread_id = 'svc', discord_thread_enabled = false WHERE id = 'e0000000-0000-4000-8000-0000000000b1';
  IF NOT EXISTS (SELECT 1 FROM public.lessons WHERE id = 'e0000000-0000-4000-8000-0000000000b1' AND discord_thread_id = 'svc') THEN
    RAISE EXCEPTION '7u service role should be allowed to write Discord columns';
  END IF;
  RAISE NOTICE 'OK 7u service role skriver Discord-kolumner';
  IF has_function_privilege('authenticated', 'public.protect_module_discord_columns()', 'EXECUTE')
     OR has_function_privilege('anon', 'public.protect_lesson_discord_columns()', 'EXECUTE') THEN
    RAISE EXCEPTION '7v the trigger functions should not be runnable by anon/authenticated';
  END IF;

  -- ── 8. Create a course: INSERT … RETURNING and protection ──────────────────
  PERFORM pg_temp.expect('8a A creates a course and reads it back directly (RETURNING)',
    pg_temp.as_user(v_a, $q$INSERT INTO public.courses (id, title, slug, is_free, price_cents, coaching_price_cents)
      VALUES ('c0000000-0000-4000-8000-0000000000a1', 'Nya A', 'test-nya-a', false, 9900, 500) RETURNING id, title, slug$q$), 'n=1');
  IF NOT EXISTS (SELECT 1 FROM public.course_instructors WHERE course_id = 'c0000000-0000-4000-8000-0000000000a1' AND user_id = v_a) THEN
    RAISE EXCEPTION '8b the creator did not become instructor on their new course';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.courses WHERE id = 'c0000000-0000-4000-8000-0000000000a1' AND is_free AND price_cents = 0 AND coaching_price_cents = 0 AND created_by = v_a) THEN
    RAISE EXCEPTION '8c price was not forced to the default / created_by missing';
  END IF;
  RAISE NOTICE 'OK 8b-c the creator became instructor, price forced to 0, created_by = A';
  -- same transaction: the creator path should only apply to the creator, not B or participants
  PERFORM pg_temp.expect('8d B does not see A''s new course in the same transaction',
    pg_temp.as_user(v_b, 'SELECT 1 FROM public.courses WHERE id = ''c0000000-0000-4000-8000-0000000000a1'''), 'n=0');
  -- an admin-created course in the same transaction is not visible to A (the creator path requires created_by = A)
  PERFORM pg_temp.expect('8e admin creates a course',
    pg_temp.as_user(v_admin, 'INSERT INTO public.courses (id, title, slug) VALUES (''c0000000-0000-4000-8000-0000000000a2'', ''Admins nya'', ''test-admins-nya'')'), 'n=1');
  PERFORM pg_temp.expect('8f A does not see admin''s new course (same transaction, created_at = now())',
    pg_temp.as_user(v_a, 'SELECT 1 FROM public.courses WHERE id = ''c0000000-0000-4000-8000-0000000000a2'''), 'n=0');
  PERFORM pg_temp.expect('8g A cannot create a course for someone else (created_by)',
    pg_temp.as_user(v_a, format('INSERT INTO public.courses (title, slug, created_by) VALUES (''Fejk'', ''test-fejk'', %L)', v_b)), 'fel 42501%');
  PERFORM pg_temp.expect('8h A cannot create an already published course',
    pg_temp.as_user(v_a, 'INSERT INTO public.courses (title, slug, is_published) VALUES (''Pub'', ''test-pub'', true)'), 'fel 42501%');
  PERFORM pg_temp.expect('8i participant cannot create a course',
    pg_temp.as_user(v_part, 'INSERT INTO public.courses (title, slug) VALUES (''Del'', ''test-del'')'), 'fel 42501%');
  PERFORM pg_temp.expect('8j anon cannot create a course',
    pg_temp.as_anon('INSERT INTO public.courses (title, slug) VALUES (''Anon'', ''test-anon'')'), 'fel 42501%');
  -- after commit (simulated: the row is no longer "new"): only the link applies
  UPDATE public.courses SET created_at = now() - interval '1 day' WHERE id = 'c0000000-0000-4000-8000-0000000000a1';
  PERFORM pg_temp.expect('8k A sees their course via the link after commit',
    pg_temp.as_user(v_a, 'SELECT 1 FROM public.courses WHERE id = ''c0000000-0000-4000-8000-0000000000a1'''), 'n=1');
  DELETE FROM public.course_instructors WHERE course_id = 'c0000000-0000-4000-8000-0000000000a1';
  PERFORM pg_temp.expect('8l admin removes A from the course ⇒ A no longer sees it (created_by gives no back door)',
    pg_temp.as_user(v_a, 'SELECT 1 FROM public.courses WHERE id = ''c0000000-0000-4000-8000-0000000000a1'''), 'n=0');

  -- ── 9. Revoked instructor (set_instructor(A,false)) ───────────────────────
  PERFORM pg_temp.expect('9a admin drar in rollen',
    pg_temp.as_user(v_admin, format('SELECT public.set_instructor(%L, false)', v_a)), 'n=1');
  PERFORM pg_temp.expect('9b A can no longer change the course',
    pg_temp.as_user(v_a, format('UPDATE public.courses SET title = ''X'' WHERE id = %L', cA)), 'n=0');
  PERFORM pg_temp.expect('9c A cannot create a module',
    pg_temp.as_user(v_a, format('INSERT INTO public.modules (course_id, title) VALUES (%L, ''X'')', cA)), 'fel 42501%');
  PERFORM pg_temp.expect('9d A cannot change or delete a module/lesson',
    pg_temp.as_user(v_a, format('UPDATE public.modules SET title = ''X'' WHERE id = %L', mA)), 'n=0');
  PERFORM pg_temp.expect('9e A cannot create a lesson',
    pg_temp.as_user(v_a, format('INSERT INTO public.lessons (module_id, title) VALUES (%L, ''X'')', mA)), 'fel 42501%');
  PERFORM pg_temp.expect('9f A cannot create a course',
    pg_temp.as_user(v_a, 'INSERT INTO public.courses (title, slug) VALUES (''Ny'', ''test-ny-efter'')'), 'fel 42501%');
  PERFORM pg_temp.expect('9g A cannot write resources/cohorts',
    pg_temp.as_user(v_a, format('INSERT INTO public.cohorts (course_id, name, start_date) VALUES (%L, ''X'', ''2026-01-01'')', cA)), 'fel 42501%');
  -- A revoked instructor should not be able to read the course content either
  -- (my_course_ids() requires an active role).
  PERFORM pg_temp.expect('9h A no longer sees their draft courses',
    pg_temp.as_user(v_a, format('SELECT 1 FROM public.courses WHERE id IN (%L, %L)', cA, cS)), 'n=0');
  PERFORM pg_temp.expect('9i ...or their modules/lessons',
    pg_temp.as_user(v_a, format('SELECT 1 FROM public.lessons WHERE id = %L', lA)), 'n=0');
  PERFORM pg_temp.expect('9j ...or participant data: enrollments',
    pg_temp.as_user(v_a, 'SELECT 1 FROM public.enrollments'), 'n=0');
  PERFORM pg_temp.expect('9k ...framsteg',
    pg_temp.as_user(v_a, 'SELECT 1 FROM public.lesson_progress'), 'n=0');
  PERFORM pg_temp.expect('9l ...deltagarlistan',
    pg_temp.as_user(v_a, format('SELECT 1 FROM public.get_my_participants(%L)', cA)), 'fel 42501%');
  PERFORM pg_temp.expect('9m ...reflektionslistan',
    pg_temp.as_user(v_a, format('SELECT 1 FROM public.get_all_reflections_for_admin(%L)', v_a)), 'fel 42501%');
  PERFORM pg_temp.expect('9n ...reflections per lesson (only public ⇒ 0)',
    pg_temp.as_user(v_a, format('SELECT 1 FROM public.get_reflections_for_lesson(%L, %L)', lA, v_a)), 'n=0');
  PERFORM pg_temp.expect('9o ...and cannot comment',
    pg_temp.as_user(v_a, format($q$INSERT INTO public.reflection_comments (reflection_id, user_id, content) VALUES ('70000000-0000-4000-8000-0000000000a1', %L, 'Nej')$q$, v_a)), 'fel 42501%');
  PERFORM pg_temp.expect('9p admin gives the role back',
    pg_temp.as_user(v_admin, format('SELECT public.set_instructor(%L, true)', v_a)), 'n=1');
  PERFORM pg_temp.expect('9q A can write again',
    pg_temp.as_user(v_a, format('UPDATE public.courses SET title = ''Tillbaka'' WHERE id = %L', cA)), 'n=1');
  PERFORM pg_temp.expect('9r ...and sees their courses again',
    pg_temp.as_user(v_a, format('SELECT 1 FROM public.courses WHERE id IN (%L, %L)', cA, cS)), 'n=2');

  -- ── 10. Storage (bucket media) ────────────────────────────────────────────
  -- Instructors only upload to and list their own folder (more cases in media_foldrar.sql).
  INSERT INTO storage.buckets (id, name, public) VALUES ('media', 'media', true) ON CONFLICT (id) DO NOTHING;
  PERFORM pg_temp.expect('10a A laddar upp png',
    pg_temp.as_user(v_a, format($q$INSERT INTO storage.objects (bucket_id, name, owner_id, metadata) VALUES ('media', 'instructors/%1$s/a1.png', %1$L, '{"mimetype":"image/png"}')$q$, v_a)), 'n=1');
  PERFORM pg_temp.expect('10a2 A cannot upload outside their own folder',
    pg_temp.as_user(v_a, format($q$INSERT INTO storage.objects (bucket_id, name, owner_id, metadata) VALUES ('media', 'a1.png', %L, '{"mimetype":"image/png"}')$q$, v_a)), 'fel 42501%');
  PERFORM pg_temp.expect('10b A uploads a pdf with upper case in the file name',
    pg_temp.as_user(v_a, format($q$INSERT INTO storage.objects (bucket_id, name, owner_id, metadata) VALUES ('media', 'instructors/%1$s/A2.PDF', %1$L, '{"mimetype":"application/pdf"}')$q$, v_a)), 'n=1');
  PERFORM pg_temp.expect('10c A laddar upp docx',
    pg_temp.as_user(v_a, format($q$INSERT INTO storage.objects (bucket_id, name, owner_id, metadata) VALUES ('media', 'instructors/%1$s/a3.docx', %1$L, '{"mimetype":"application/vnd.openxmlformats-officedocument.wordprocessingml.document"}')$q$, v_a)), 'n=1');
  PERFORM pg_temp.expect('10c2 mimetype with parameters and upper case is accepted (text/plain;charset, Image/PNG)',
    pg_temp.as_user(v_a, format($q$INSERT INTO storage.objects (bucket_id, name, owner_id, metadata) VALUES ('media', 'instructors/%1$s/a4.txt', %1$L, '{"mimetype":"text/plain;charset=UTF-8"}'), ('media', 'instructors/%1$s/a5.png', %1$L, '{"mimetype":"Image/PNG"}')$q$, v_a)), 'n=2');
  PERFORM pg_temp.expect('10c3 browser variants of audio are accepted (audio/x-m4a)',
    pg_temp.as_user(v_a, format($q$INSERT INTO storage.objects (bucket_id, name, owner_id, metadata) VALUES ('media', 'instructors/%1$s/a6.m4a', %1$L, '{"mimetype":"audio/x-m4a"}')$q$, v_a)), 'n=1');
  PERFORM pg_temp.expect('10c4 text/html;charset on .txt is denied',
    pg_temp.as_user(v_a, format($q$INSERT INTO storage.objects (bucket_id, name, owner_id, metadata) VALUES ('media', 'instructors/%1$s/a7.txt', %1$L, '{"mimetype":"text/html;charset=UTF-8"}')$q$, v_a)), 'fel 42501%');
  PERFORM pg_temp.expect('10c5 audio/ smuggling text/html is denied',
    pg_temp.as_user(v_a, format($q$INSERT INTO storage.objects (bucket_id, name, owner_id, metadata) VALUES ('media', 'instructors/%1$s/a8.mp3', %1$L, '{"mimetype":"audio/mpeg\nx;text/html"}')$q$, v_a)), 'fel 42501%');
  PERFORM pg_temp.expect('10d A cannot upload .svg',
    pg_temp.as_user(v_a, format($q$INSERT INTO storage.objects (bucket_id, name, owner_id, metadata) VALUES ('media', 'instructors/%1$s/x.svg', %1$L, '{"mimetype":"image/svg+xml"}')$q$, v_a)), 'fel 42501%');
  PERFORM pg_temp.expect('10e A cannot upload .html',
    pg_temp.as_user(v_a, format($q$INSERT INTO storage.objects (bucket_id, name, owner_id, metadata) VALUES ('media', 'instructors/%1$s/x.html', %1$L, '{"mimetype":"text/html"}')$q$, v_a)), 'fel 42501%');
  PERFORM pg_temp.expect('10f A cannot upload .js',
    pg_temp.as_user(v_a, format($q$INSERT INTO storage.objects (bucket_id, name, owner_id, metadata) VALUES ('media', 'instructors/%1$s/x.js', %1$L, '{"mimetype":"text/javascript"}')$q$, v_a)), 'fel 42501%');
  PERFORM pg_temp.expect('10g .png with mimetype text/html is denied (Content-Type is served as given)',
    pg_temp.as_user(v_a, format($q$INSERT INTO storage.objects (bucket_id, name, owner_id, metadata) VALUES ('media', 'instructors/%1$s/x.png', %1$L, '{"mimetype":"text/html"}')$q$, v_a)), 'fel 42501%');
  PERFORM pg_temp.expect('10h .png without a mimetype is denied',
    pg_temp.as_user(v_a, format($q$INSERT INTO storage.objects (bucket_id, name, owner_id, metadata) VALUES ('media', 'instructors/%1$s/y.png', %1$L, '{}')$q$, v_a)), 'fel 42501%');
  PERFORM pg_temp.expect('10i a file name without an allowed extension ending in .png.html is denied',
    pg_temp.as_user(v_a, format($q$INSERT INTO storage.objects (bucket_id, name, owner_id, metadata) VALUES ('media', 'instructors/%1$s/x.png.html', %1$L, '{"mimetype":"image/png"}')$q$, v_a)), 'fel 42501%');
  PERFORM pg_temp.expect('10j A cannot upload to another bucket',
    pg_temp.as_user(v_a, format($q$INSERT INTO storage.objects (bucket_id, name, owner_id, metadata) VALUES ('annan', 'instructors/%1$s/a.png', %1$L, '{"mimetype":"image/png"}')$q$, v_a)), 'fel %');
  PERFORM pg_temp.expect('10k participant cannot upload',
    pg_temp.as_user(v_part, format($q$INSERT INTO storage.objects (bucket_id, name, owner_id, metadata) VALUES ('media', 'instructors/%1$s/p.png', %1$L, '{"mimetype":"image/png"}')$q$, v_part)), 'fel 42501%');
  PERFORM pg_temp.expect('10l anon cannot upload',
    pg_temp.as_anon($q$INSERT INTO storage.objects (bucket_id, name, metadata) VALUES ('media', 'anon.png', '{"mimetype":"image/png"}')$q$), 'fel 42501%');
  PERFORM pg_temp.expect('10m admin can still upload (no file type limit, unchanged)',
    pg_temp.as_user(v_admin, format($q$INSERT INTO storage.objects (bucket_id, name, owner_id, metadata) VALUES ('media', 'admin.svg', %L, '{"mimetype":"image/svg+xml"}')$q$, v_admin)), 'n=1');
  PERFORM pg_temp.expect('10n B laddar upp png',
    pg_temp.as_user(v_b, format($q$INSERT INTO storage.objects (bucket_id, name, owner_id, metadata) VALUES ('media', 'instructors/%1$s/b1.png', %1$L, '{"mimetype":"image/png"}')$q$, v_b)), 'n=1');
  -- Listing: admin everything, an instructor their own folder
  PERFORM pg_temp.expect('10o A lists only their own 6 objects',
    pg_temp.as_user(v_a, 'SELECT 1 FROM storage.objects'), 'n=6');
  PERFORM pg_temp.expect('10o2 participant lists nothing',
    pg_temp.as_user(v_part, 'SELECT 1 FROM storage.objects'), 'n=0');
  PERFORM pg_temp.expect('10p admin lists all 8 (6 from A, admin, b1)',
    pg_temp.as_user(v_admin, 'SELECT 1 FROM storage.objects'), 'n=8');
  -- DELETE: only own. storage.protect_delete requires the flag for SQL deletion.
  PERFORM set_config('storage.allow_delete_query', 'true', true);
  PERFORM pg_temp.expect('10q A cannot delete B''s object',
    pg_temp.as_user(v_a, 'DELETE FROM storage.objects WHERE name LIKE ''%/b1.png'''), 'n=0');
  PERFORM pg_temp.expect('10r A cannot delete admin''s object',
    pg_temp.as_user(v_a, 'DELETE FROM storage.objects WHERE name = ''admin.svg'''), 'n=0');
  PERFORM pg_temp.expect('10s A deletes only their own 6 objects (not all)',
    pg_temp.as_user(v_a, 'DELETE FROM storage.objects'), 'n=6');
  PERFORM pg_temp.expect('10s2 left: admin''s and B''s',
    pg_temp.as_user(v_admin, 'SELECT 1 FROM storage.objects'), 'n=2');
  PERFORM pg_temp.expect('10t participant cannot delete',
    pg_temp.as_user(v_part, 'DELETE FROM storage.objects'), 'n=0');
  PERFORM pg_temp.expect('10u admin deletes B''s object (unchanged)',
    pg_temp.as_user(v_admin, 'DELETE FROM storage.objects WHERE name LIKE ''%/b1.png'''), 'n=1');
  PERFORM set_config('storage.allow_delete_query', '', true);

  -- ── 11. Unchanged for participants and anon ─────────────────────────────────
  PERFORM pg_temp.expect('11a participant sees their 4 enrollments and nobody else''s',
    pg_temp.as_user(v_part, 'SELECT 1 FROM public.enrollments'), 'n=4');
  PERFORM pg_temp.expect('11b participant does not see draft courses',
    pg_temp.as_user(v_part, format('SELECT 1 FROM public.courses WHERE id IN %s', courses3)), 'n=0');
  PERFORM pg_temp.expect('11c participant sees a lesson in a published course they are enrolled in',
    pg_temp.as_user(v_part, 'SELECT 1 FROM public.lessons WHERE id = ''e0000000-0000-4000-8000-00000000000d'''), 'n=1');
  PERFORM pg_temp.expect('11d participant does not see lessons in draft courses',
    pg_temp.as_user(v_part, format('SELECT 1 FROM public.lessons WHERE id = %L', lA)), 'n=0');
  PERFORM pg_temp.expect('11e participant can change their own progress',
    pg_temp.as_user(v_part, format('DELETE FROM public.lesson_progress WHERE lesson_id = %L', lA)), 'n=1');
  PERFORM pg_temp.expect('11f participant cannot change course/module/lesson',
    pg_temp.as_user(v_part, format('UPDATE public.courses SET title = ''X'' WHERE id = %L', cP)), 'n=0');
  PERFORM pg_temp.expect('11g participant can save a reflection on their own lesson',
    pg_temp.as_user(v_part, format($q$INSERT INTO public.reflections (lesson_id, user_id, response_text, visibility) VALUES ('e0000000-0000-4000-8000-00000000000d', %L, 'svar', 'admin')$q$, v_part)), 'n=1');
  PERFORM pg_temp.expect('11h anon sees only the published course',
    pg_temp.as_anon(format('SELECT 1 FROM public.courses WHERE id IN (%L, %L, %L, %L)', cA, cB, cS, cP)), 'n=1');
  PERFORM pg_temp.expect('11i anon sees a module in a published course but not in a draft',
    pg_temp.as_anon('SELECT 1 FROM public.modules WHERE title LIKE ''Modul %'''), 'n=1');
  PERFORM pg_temp.expect('11j anon sees no enrollments/progress/reflections',
    pg_temp.as_anon('SELECT 1 FROM public.enrollments'), 'n=0');
  PERFORM pg_temp.expect('11k anon cannot change courses',
    pg_temp.as_anon(format('UPDATE public.courses SET title = ''X'' WHERE id = %L', cP)), 'n=0');
  PERFORM pg_temp.expect('11l admin sees all courses and can delete',
    pg_temp.as_user(v_admin, format('DELETE FROM public.courses WHERE id = %L', cB)), 'n=1');

  -- ── 12. Grants on new functions ──────────────────────────────────────────
  IF has_function_privilege('anon', 'public.get_my_participants(uuid)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.can_moderate_reflection(uuid)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.get_all_reflections_for_admin(uuid)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.get_reflections_for_lesson(uuid,uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION '12a anon has execute on an instructor function';
  END IF;
  IF NOT has_function_privilege('authenticated', 'public.get_my_participants(uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION '12b authenticated lacks execute on get_my_participants';
  END IF;
  RAISE NOTICE 'OK 12 grants';
END $$;

ROLLBACK;
