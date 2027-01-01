-- SQL test for two-step login (migration 20270101100000). Local only:
--   npm run test:db -- --container supabase_db_<project_id> two_step_login
-- Everything is rolled back. Each check prints "OK ..." or raises.
BEGIN;
CREATE FUNCTION pg_temp.expect(p_what text, p_got text, p_want text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF p_got IS DISTINCT FROM p_want THEN RAISE EXCEPTION 'FAIL %: got %, want %', p_what, p_got, p_want; END IF;
  RAISE NOTICE 'OK %', p_what;
END $$;
-- Runs p_sql as a user whose token has the level p_aal (NULL = no such claim), and gives the first value or the error code.
CREATE FUNCTION pg_temp.as_user(p_uid uuid, p_aal text, p_sql text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE r text;
BEGIN
  PERFORM set_config('request.jwt.claims', jsonb_strip_nulls(jsonb_build_object('sub', p_uid, 'role', 'authenticated', 'aal', p_aal))::text, true);
  SET LOCAL ROLE authenticated;
  BEGIN EXECUTE p_sql INTO r;
  EXCEPTION WHEN OTHERS THEN r := 'error ' || SQLSTATE; END;
  RESET ROLE; PERFORM set_config('request.jwt.claims', '', true); RETURN r;
END $$;

INSERT INTO auth.users (id, email, instance_id, aud, role)
SELECT ('b0000000-0000-4000-8000-00000000000' || n)::uuid, u || '@test.invalid', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated'
  FROM (VALUES (1,'admin'),(2,'ina'),(3,'pia')) v(n, u);
INSERT INTO public.profiles (id, email) SELECT id, email FROM auth.users WHERE email LIKE '%@test.invalid' ON CONFLICT (id) DO NOTHING;
UPDATE public.profiles SET is_admin = true WHERE email = 'admin@test.invalid';
UPDATE public.profiles SET is_instructor = true WHERE email = 'ina@test.invalid';
\set admin '''b0000000-0000-4000-8000-000000000001'''
\set ina '''b0000000-0000-4000-8000-000000000002'''
\set pia '''b0000000-0000-4000-8000-000000000003'''
INSERT INTO public.courses (id, title, slug, language, is_published) VALUES ('cb000000-0000-4000-8000-000000000001', 'Draft', 'tsl-draft', 'en', false);
INSERT INTO public.course_instructors (course_id, user_id) VALUES ('cb000000-0000-4000-8000-000000000001', :ina);
INSERT INTO public.payments (user_id, amount_cents, currency, status) VALUES (:pia, 100, 'sek', 'completed');
INSERT INTO public.campaigns (name, title, slug, starts_at, ends_at) VALUES ('C', 'C', 'tsl-c', now(), now() + interval '1 day');

\set access '$q$SELECT concat_ws('','', a->>''is_admin'', a->>''is_instructor'', a->>''code_needed'') FROM my_access() a$q$'
\set drafts '$q$SELECT count(*)::text FROM courses WHERE slug = ''tsl-draft''$q$'
\set payments '$q$SELECT count(*)::text FROM payments$q$'

-- 1. Without an authenticator nothing changes
SELECT pg_temp.expect('admin, no authenticator', pg_temp.as_user(:admin, 'aal1', :access), 'true,false,false');
SELECT pg_temp.expect('admin, token without a level', pg_temp.as_user(:admin, NULL, :access), 'true,false,false');
SELECT pg_temp.expect('instructor, no authenticator', pg_temp.as_user(:ina, 'aal1', :access), 'false,true,false');
SELECT pg_temp.expect('instructor reads the draft', pg_temp.as_user(:ina, 'aal1', :drafts), '1');
SELECT pg_temp.expect('participant', pg_temp.as_user(:pia, 'aal1', :access), 'false,false,false');

-- 2. An authenticator that was never confirmed does not count: a setup left halfway locks nobody out
INSERT INTO auth.mfa_factors (id, user_id, friendly_name, factor_type, status, created_at, updated_at, secret)
SELECT gen_random_uuid(), id, 'app', 'totp', 'unverified', now(), now(), 'x' FROM auth.users WHERE email LIKE '%@test.invalid';
SELECT pg_temp.expect('admin, unfinished setup', pg_temp.as_user(:admin, 'aal1', :access), 'true,false,false');

-- 3. With a verified one the password alone gives no rights
UPDATE auth.mfa_factors SET status = 'verified' WHERE user_id IN (:admin, :ina, :pia);
SELECT pg_temp.expect('admin before the code', pg_temp.as_user(:admin, 'aal1', :access), 'false,false,true');
SELECT pg_temp.expect('admin, token without a level, before the code', pg_temp.as_user(:admin, NULL, :access), 'false,false,true');
SELECT pg_temp.expect('no payments before the code', pg_temp.as_user(:admin, 'aal1', :payments), '0');
SELECT pg_temp.expect('no user list before the code', pg_temp.as_user(:admin, 'aal1', 'SELECT count(*)::text FROM get_admin_users()'), 'error P0001');
SELECT pg_temp.expect('no deletion before the code', pg_temp.as_user(:admin, 'aal1', $q$SELECT delete_user('b0000000-0000-4000-8000-000000000003')::text$q$), 'error P0001');
SELECT pg_temp.expect('no campaign change before the code', pg_temp.as_user(:admin, 'aal1', $q$UPDATE campaigns SET title = 'X' WHERE slug = 'tsl-c' RETURNING title$q$), NULL);
SELECT pg_temp.expect('no upload before the code', pg_temp.as_user(:admin, 'aal1', $q$INSERT INTO storage.objects (bucket_id, name) VALUES ('media', 'tsl.png') RETURNING name$q$), 'error 42501');
SELECT pg_temp.expect('instructor before the code', pg_temp.as_user(:ina, 'aal1', :access), 'false,false,true');
SELECT pg_temp.expect('instructor cannot read the draft before the code', pg_temp.as_user(:ina, 'aal1', :drafts), '0');
SELECT pg_temp.expect('instructor page before the code', pg_temp.as_user(:ina, 'aal1', $q$INSERT INTO instructor_pages (user_id, slug, display_name)
  VALUES ('b0000000-0000-4000-8000-000000000002', 'tsl-ina', 'Ina') RETURNING slug$q$), 'error 42501');
SELECT pg_temp.expect('the own profile can still be read', pg_temp.as_user(:admin, 'aal1', $q$SELECT count(*)::text FROM profiles WHERE id = 'b0000000-0000-4000-8000-000000000001'$q$), '1');
SELECT pg_temp.expect('a role cannot be given before the code', pg_temp.as_user(:admin, 'aal1', $q$SELECT set_instructor('b0000000-0000-4000-8000-000000000003', true)::text$q$), 'error 42501');

-- 4. After the code everything is as usual
SELECT pg_temp.expect('admin after the code', pg_temp.as_user(:admin, 'aal2', :access), 'true,false,false');
SELECT pg_temp.expect('payments after the code', pg_temp.as_user(:admin, 'aal2', :payments), '1');
SELECT pg_temp.expect('user list after the code', pg_temp.as_user(:admin, 'aal2', 'SELECT (count(*) >= 3)::text FROM get_admin_users()'), 'true');
SELECT pg_temp.expect('campaign change after the code', pg_temp.as_user(:admin, 'aal2', $q$UPDATE campaigns SET title = 'X' WHERE slug = 'tsl-c' RETURNING title$q$), 'X');
SELECT pg_temp.expect('instructor after the code', pg_temp.as_user(:ina, 'aal2', :access), 'false,true,false');
SELECT pg_temp.expect('instructor reads the draft after the code', pg_temp.as_user(:ina, 'aal2', :drafts), '1');
SELECT pg_temp.expect('a code gives a participant no rights', pg_temp.as_user(:pia, 'aal2', :access), 'false,false,false');

-- 5. Who may call what
SELECT pg_temp.expect('anon cannot call my_access', has_function_privilege('anon', 'public.my_access()', 'EXECUTE')::text, 'false');
SELECT pg_temp.expect('the inner check is not callable', has_function_privilege('authenticated', 'public._login_confirmed()', 'EXECUTE')::text, 'false');

-- 6. Nothing reads the role columns past the rule. A new policy or function asks is_admin(), is_instructor(),
-- my_course_ids() or owns_course(). The functions listed here are about somebody else than the caller, or check the
-- rule as well.
SELECT pg_temp.expect('policies that read the role columns themselves', (
  SELECT coalesce(string_agg(tablename || '.' || policyname, ', ' ORDER BY policyname), 'none') FROM pg_policies
   WHERE coalesce(qual, '') || coalesce(with_check, '') ~ '\.(is_admin|is_instructor)\M(?!\()'
     AND policyname NOT IN ('instructor_pages_insert_own', 'instructor_pages_update_own')), 'none');
SELECT pg_temp.expect('functions that read the role columns themselves', (
  SELECT coalesce(string_agg(proname, ', ' ORDER BY proname), 'none') FROM pg_proc
   WHERE pronamespace = 'public'::regnamespace AND prosrc ~ 'auth\.uid'
     AND regexp_replace(prosrc, '--[^\n]*', '', 'g') ~* '\m(is_admin|is_instructor)\M(?!\()'
     AND proname NOT IN ('is_admin', 'is_instructor', 'my_course_ids', 'my_access', 'make_admin',
       'prevent_self_role_escalation', 'add_creator_as_instructor', 'get_admin_users')), 'none');
SELECT pg_temp.expect('get_admin_users asks is_admin()', (SELECT (prosrc ~ 'NOT public\.is_admin\(\)')::text FROM pg_proc WHERE proname = 'get_admin_users'), 'true');
ROLLBACK;
