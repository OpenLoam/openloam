-- SQL test for course certificates (migration 20261223240000). Local only:
--   docker exec -i supabase_db_<project_id> psql -U postgres -v ON_ERROR_STOP=1 -X < supabase/tests/certificates.sql
-- Everything is rolled back. Each check prints "OK ..." or raises.
BEGIN;
CREATE FUNCTION pg_temp.expect(p_what text, p_got text, p_want text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF p_got IS DISTINCT FROM p_want THEN RAISE EXCEPTION 'FAIL %: got %, want %', p_what, p_got, p_want; END IF;
  RAISE NOTICE 'OK %', p_what;
END $$;
CREATE FUNCTION pg_temp.as_user(p_uid uuid, p_sql text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE n int; r text;
BEGIN
  IF p_uid IS NULL THEN PERFORM set_config('request.jwt.claims', '{"role":"anon"}', true); SET LOCAL ROLE anon;
  ELSE PERFORM set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true); SET LOCAL ROLE authenticated; END IF;
  BEGIN EXECUTE p_sql; GET DIAGNOSTICS n = ROW_COUNT; r := 'n=' || n;
  EXCEPTION WHEN OTHERS THEN r := 'error ' || SQLSTATE; END;
  RESET ROLE; PERFORM set_config('request.jwt.claims', '', true); RETURN r;
END $$;
-- The value a call returns, instead of the number of rows
CREATE FUNCTION pg_temp.val(p_uid uuid, p_sql text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE r text;
BEGIN
  IF p_uid IS NULL THEN PERFORM set_config('request.jwt.claims', '{"role":"anon"}', true); SET LOCAL ROLE anon;
  ELSE PERFORM set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true); SET LOCAL ROLE authenticated; END IF;
  BEGIN EXECUTE p_sql INTO r; EXCEPTION WHEN OTHERS THEN r := 'error ' || SQLSTATE; END;
  RESET ROLE; PERFORM set_config('request.jwt.claims', '', true); RETURN r;
END $$;
-- State of a certificate: none, valid or the reason it was revoked
CREATE FUNCTION pg_temp.cert(p_user uuid, p_course uuid) RETURNS text LANGUAGE sql AS $$
  SELECT COALESCE((SELECT COALESCE(revoked_reason, 'valid') FROM certificates WHERE user_id = p_user AND course_id = p_course), 'none') $$;

\set admin '''a0000000-0000-4000-8000-000000000001'''
\set instr '''a0000000-0000-4000-8000-000000000002'''
\set anna  '''a0000000-0000-4000-8000-000000000003'''
\set bo    '''a0000000-0000-4000-8000-000000000004'''
\set k1    '''c0000000-0000-4000-8000-000000000001'''
\set k2    '''c0000000-0000-4000-8000-000000000002'''

INSERT INTO auth.users (id, email, instance_id, aud, role)
SELECT ('a0000000-0000-4000-8000-00000000000' || n)::uuid, u || '@test.invalid', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated'
  FROM (VALUES (1,'admin'),(2,'instr'),(3,'anna'),(4,'bo')) v(n, u);
INSERT INTO public.profiles (id, email) SELECT id, email FROM auth.users WHERE email LIKE '%@test.invalid' ON CONFLICT (id) DO NOTHING;
UPDATE public.profiles SET is_admin = true WHERE id = :admin;
UPDATE public.profiles SET is_instructor = true WHERE id = :instr;
UPDATE public.profiles SET name = 'Anna A' WHERE id = :anna;
UPDATE public.profiles SET name = NULL WHERE id = :bo;
INSERT INTO public.courses (id, title, slug, language) VALUES (:k1, 'K1', 'cert-k1', 'sv'), (:k2, 'K2', 'cert-k2', 'en');
INSERT INTO public.course_instructors (course_id, user_id) VALUES (:k1, :instr);
INSERT INTO public.cohorts (id, course_id, name, start_date) VALUES
  ('e0000000-0000-4000-8000-000000000001', :k1, 'o', current_date), ('e0000000-0000-4000-8000-000000000002', :k2, 'o', current_date);
INSERT INTO public.modules (id, course_id, title) VALUES
  ('b0000000-0000-4000-8000-000000000001', :k1, 'M'), ('b0000000-0000-4000-8000-000000000002', :k2, 'M');
INSERT INTO public.lessons (id, module_id, title, content_type) VALUES
  ('f0000000-0000-4000-8000-000000000001', 'b0000000-0000-4000-8000-000000000001', 'L1', 'text'),
  ('f0000000-0000-4000-8000-000000000002', 'b0000000-0000-4000-8000-000000000001', 'L2', NULL),
  ('f0000000-0000-4000-8000-000000000003', 'b0000000-0000-4000-8000-000000000001', 'Coaching', 'coaching'),
  ('f0000000-0000-4000-8000-000000000004', 'b0000000-0000-4000-8000-000000000002', 'L1', 'text');
INSERT INTO public.enrollments (user_id, course_id, cohort_id, payment_status) VALUES
  (:anna, :k1, 'e0000000-0000-4000-8000-000000000001', 'paid'), (:bo, :k1, 'e0000000-0000-4000-8000-000000000001', 'free'),
  (:anna, :k2, 'e0000000-0000-4000-8000-000000000002', 'free');

-- ── Off by default ──
SELECT pg_temp.expect('off by default', (SELECT certificate_mode FROM courses WHERE id = :k1), 'off');
INSERT INTO lesson_progress (user_id, lesson_id) VALUES (:anna, 'f0000000-0000-4000-8000-000000000001');
SELECT pg_temp.expect('admin cannot issue when off', pg_temp.val(:admin, $q$SELECT set_certificate('c0000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000003', true)$q$), 'off');

-- ── All lessons done ──
UPDATE courses SET certificate_mode = 'lessons' WHERE id = :k1;
\set claim1 'SELECT claim_my_certificate(''c0000000-0000-4000-8000-000000000001'')->>''status'''
SELECT pg_temp.expect('half done: nothing', pg_temp.val(:anna, :'claim1'), 'not_completed');
SELECT pg_temp.expect('nor by hand', pg_temp.val(:admin, $q$SELECT set_certificate('c0000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000003', true)$q$), 'not_completed');
SELECT pg_temp.expect('the participant marks the last lesson', pg_temp.as_user(:anna, $q$INSERT INTO lesson_progress (user_id, lesson_id) VALUES ('a0000000-0000-4000-8000-000000000003', 'f0000000-0000-4000-8000-000000000002')$q$), 'n=1');
SELECT pg_temp.expect('issued automatically, coaching not counted', pg_temp.cert(:anna, :k1), 'valid');
SELECT pg_temp.expect('name, course and language are stored', (SELECT participant_name || '|' || course_title || '|' || language || '|' || (issued_by IS NULL) FROM certificates), 'Anna A|K1|sv|true');
SELECT pg_temp.expect('with coaching the coaching lesson counts', (SELECT _course_completed(:anna, :k1)::text FROM (SELECT 1) x), 'true');
UPDATE enrollments SET purchase_type = 'bundle' WHERE user_id = :anna AND course_id = :k1;
SELECT pg_temp.expect('... and is missing', _course_completed(:anna, :k1)::text, 'false');
UPDATE enrollments SET purchase_type = 'course' WHERE user_id = :anna AND course_id = :k1;

-- No name: the lesson is still marked as done, and the certificate comes when the name is there
INSERT INTO lesson_progress (user_id, lesson_id) VALUES (:bo, 'f0000000-0000-4000-8000-000000000001'), (:bo, 'f0000000-0000-4000-8000-000000000002');
SELECT pg_temp.expect('no name: no certificate', pg_temp.cert(:bo, :k1), 'none');
SELECT pg_temp.expect('... and the participant is told', pg_temp.val(:bo, :'claim1'), 'name_missing');
UPDATE profiles SET name = 'Bo B' WHERE id = :bo;
SELECT pg_temp.expect('issued once the name is there', pg_temp.val(:bo, :'claim1'), 'ok');

-- ── Access ──
\set readall 'SELECT * FROM certificates'
SELECT pg_temp.expect('participant sees only their own', pg_temp.as_user(:anna, :'readall'), 'n=1');
SELECT pg_temp.expect('the course''s instructor sees both', pg_temp.as_user(:instr, :'readall'), 'n=2');
SELECT pg_temp.expect('admin sees both', pg_temp.as_user(:admin, :'readall'), 'n=2');
SELECT pg_temp.expect('anon cannot list', pg_temp.as_user(NULL, :'readall'), 'error 42501');
SELECT pg_temp.expect('participant cannot create', pg_temp.as_user(:anna, $q$INSERT INTO certificates (user_id, participant_name, course_title, language) VALUES ('a0000000-0000-4000-8000-000000000003', 'x', 'x', 'sv')$q$), 'error 42501');
SELECT pg_temp.expect('participant cannot change', pg_temp.as_user(:anna, $q$UPDATE certificates SET participant_name = 'x'$q$), 'error 42501');
SELECT pg_temp.expect('admin cannot write directly', pg_temp.as_user(:admin, 'DELETE FROM certificates'), 'error 42501');
SELECT pg_temp.expect('participant cannot use the admin function', pg_temp.val(:anna, $q$SELECT set_certificate('c0000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000003', true)$q$), 'error 42501');
SELECT pg_temp.expect('instructor cannot in another course', pg_temp.val(:instr, $q$SELECT set_certificate('c0000000-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000003', true)$q$), 'error 42501');
SELECT pg_temp.expect('internal function is closed', pg_temp.val(:admin, $q$SELECT _issue_certificate('a0000000-0000-4000-8000-000000000003', 'c0000000-0000-4000-8000-000000000001', NULL)$q$), 'error 42501');
SELECT pg_temp.expect('anon cannot claim', pg_temp.val(NULL, :'claim1'), 'error 42501');

-- ── The public check ──
SELECT id AS cid FROM certificates WHERE user_id = :anna \gset
\set verify 'SELECT v::text FROM verify_certificate(''' :cid ''') v'
SELECT pg_temp.expect('anyone with the id sees name, course and date', pg_temp.val(NULL, :'verify'), format('("Anna A",K1,%s)', (now() AT TIME ZONE 'Europe/Stockholm')::date));
SELECT pg_temp.expect('an unknown id gives nothing', pg_temp.as_user(NULL, 'SELECT * FROM verify_certificate(gen_random_uuid())'), 'n=0');

-- ── Removed, refunded, bought again ──
UPDATE enrollments SET payment_status = 'removed', removed_at = now(), status_before_removal = 'paid' WHERE user_id = :anna AND course_id = :k1;
SELECT pg_temp.expect('stays valid after removal', pg_temp.cert(:anna, :k1), 'valid');
UPDATE enrollments SET payment_status = 'refunded' WHERE user_id = :anna AND course_id = :k1;
SELECT pg_temp.expect('revoked by a refund', pg_temp.cert(:anna, :k1), 'refunded');
SELECT pg_temp.expect('... and the check shows nothing', pg_temp.as_user(NULL, :'verify'), 'n=0');
SELECT pg_temp.expect('... and cannot be claimed', pg_temp.val(:anna, :'claim1'), 'not_active');
UPDATE enrollments SET payment_status = 'paid' WHERE user_id = :anna AND course_id = :k1;
SELECT pg_temp.expect('bought again: valid again', pg_temp.val(:anna, :'claim1'), 'ok');
UPDATE enrollments SET payment_status = 'invoiced' WHERE user_id = :anna AND course_id = :k1;
UPDATE enrollments SET payment_status = 'cancelled' WHERE user_id = :anna AND course_id = :k1;
SELECT pg_temp.expect('a cancelled invoice revokes too', pg_temp.cert(:anna, :k1), 'refunded');

-- ── Revoked by hand ──
UPDATE certificates SET issued_on = '2026-01-02' WHERE user_id = :bo;
UPDATE profiles SET name = 'Bo Berg' WHERE id = :bo;
\set setbo 'SELECT set_certificate(''c0000000-0000-4000-8000-000000000001'', ''a0000000-0000-4000-8000-000000000004'', '
SELECT pg_temp.expect('the instructor revokes', pg_temp.val(:instr, :'setbo' || 'false)'), 'ok');
SELECT pg_temp.expect('... it is revoked', pg_temp.cert(:bo, :k1), 'manual');
SELECT pg_temp.expect('... and not issued again automatically', pg_temp.val(:bo, :'claim1'), 'revoked');
SELECT pg_temp.expect('issued again by hand', pg_temp.val(:instr, :'setbo' || 'true)'), 'ok');
SELECT pg_temp.expect('... with the new name and the old date', (SELECT participant_name || ' ' || issued_on FROM certificates WHERE user_id = :bo), 'Bo Berg 2026-01-02');

-- ── Marked by hand ──
UPDATE courses SET certificate_mode = 'manual' WHERE id = :k2;
INSERT INTO lesson_progress (user_id, lesson_id) VALUES (:anna, 'f0000000-0000-4000-8000-000000000004');
SELECT pg_temp.expect('finished lessons do not issue it', pg_temp.cert(:anna, :k2), 'none');
SELECT pg_temp.expect('... nor the participant', pg_temp.val(:anna, $q$SELECT claim_my_certificate('c0000000-0000-4000-8000-000000000002')->>'status'$q$), 'not_marked');
SELECT pg_temp.expect('the admin does', pg_temp.val(:admin, $q$SELECT set_certificate('c0000000-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000003', true)$q$), 'ok');
SELECT pg_temp.expect('... in the course''s language', (SELECT language || '|' || (issued_by = :admin) FROM certificates WHERE user_id = :anna AND course_id = :k2), 'en|true');
SELECT pg_temp.expect('someone not enrolled cannot get one', pg_temp.val(:admin, $q$SELECT set_certificate('c0000000-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000004', true)$q$), 'not_active');

-- ── Deleted course and account ──
DELETE FROM courses WHERE id = :k2;
SELECT pg_temp.expect('survives a deleted course', (SELECT course_title FROM certificates WHERE user_id = :anna AND course_id IS NULL), 'K2');
DELETE FROM auth.users WHERE id = :anna;
SELECT pg_temp.expect('disappears with the account', (SELECT count(*)::text FROM certificates WHERE participant_name = 'Anna A'), '0');
ROLLBACK;
