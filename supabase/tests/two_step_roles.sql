-- SQL test for the roles in two-step login (migration 20270101110000). Local only:
--   npm run test:db -- --container supabase_db_<project_id> two_step_roles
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

\set access '$q$SELECT concat_ws('','', a->>''is_admin'', a->>''is_instructor'', a->>''code_needed'', a->>''setup_needed'', a->>''required'', a->>''can_set_up'') FROM my_access() a$q$'
\set status '$q$SELECT string_agg(concat_ws(''/'', split_part(email, ''@'', 1), authenticators, (last_reset_at IS NOT NULL)), '' '' ORDER BY email) FROM get_two_step_status() WHERE email LIKE ''%@test.invalid''$q$'
CREATE FUNCTION pg_temp.policy(p_uid uuid, p_aal text, p_a text, p_i text, p_p text) RETURNS text LANGUAGE sql AS $$
  SELECT pg_temp.as_user(p_uid, p_aal, format('SELECT set_two_step_policy(%L, %L, %L)::text', p_a, p_i, p_p)) $$;

-- 1. The defaults change nothing
SELECT pg_temp.expect('admin', pg_temp.as_user(:admin, 'aal1', :access), 'true,false,false,false,false,true');
SELECT pg_temp.expect('instructor', pg_temp.as_user(:ina, 'aal1', :access), 'false,true,false,false,false,true');
SELECT pg_temp.expect('participant', pg_temp.as_user(:pia, 'aal1', :access), 'false,false,false,false,false,false');

-- 2. Who may change it
SELECT pg_temp.expect('an instructor cannot', pg_temp.policy(:ina, 'aal1', 'optional', 'off', 'off'), 'error 42501');
SELECT pg_temp.expect('nobody writes in the table', pg_temp.as_user(:admin, 'aal1', $q$UPDATE two_step_policy SET admin = 'required' RETURNING admin$q$), 'error 42501');
SELECT pg_temp.expect('an instructor does not see it', pg_temp.as_user(:ina, 'aal1', 'SELECT count(*)::text FROM two_step_policy'), '0');
SELECT pg_temp.expect('admins cannot be off', pg_temp.policy(:admin, 'aal1', 'off', 'optional', 'off'), 'error 23514');
SELECT pg_temp.expect('participants cannot be required', pg_temp.policy(:admin, 'aal1', 'optional', 'optional', 'required'), 'error 23514');
SELECT pg_temp.expect('an admin without a code cannot require it of admins', pg_temp.policy(:admin, 'aal1', 'required', 'optional', 'off'), 'error P0001');
SELECT pg_temp.expect('and nothing was saved', (SELECT admin FROM two_step_policy), 'optional');

-- 3. Required of instructors: those without an authenticator have no rights until it is set up
SELECT pg_temp.expect('an admin can require it of instructors', pg_temp.policy(:admin, 'aal1', 'optional', 'required', 'optional'), '');
SELECT pg_temp.expect('instructor must set it up', pg_temp.as_user(:ina, 'aal1', :access), 'false,false,false,true,true,true');
SELECT pg_temp.expect('the admin is not affected', pg_temp.as_user(:admin, 'aal1', :access), 'true,false,false,false,false,true');
SELECT pg_temp.expect('a participant may use it now', pg_temp.as_user(:pia, 'aal1', :access), 'false,false,false,false,false,true');
INSERT INTO auth.mfa_factors (id, user_id, friendly_name, factor_type, status, created_at, updated_at, secret)
SELECT gen_random_uuid(), id, 'app', 'totp', 'verified', now(), now(), 'x' FROM auth.users WHERE id IN (:ina, :pia);
SELECT pg_temp.expect('set up, before the code', pg_temp.as_user(:ina, 'aal1', :access), 'false,false,true,false,true,true');
SELECT pg_temp.expect('set up, after the code', pg_temp.as_user(:ina, 'aal2', :access), 'false,true,false,false,true,true');
UPDATE profiles SET is_instructor = true WHERE id = :admin;
SELECT pg_temp.expect('the strictest of two roles applies', pg_temp.as_user(:admin, 'aal1', :access), 'false,false,false,true,true,true');
UPDATE profiles SET is_instructor = false WHERE id = :admin;

-- 4. Required of admins
SELECT pg_temp.expect('an admin who entered a code can', pg_temp.policy(:admin, 'aal2', 'required', 'off', 'off'), '');
SELECT pg_temp.expect('admin without an authenticator', pg_temp.as_user(:admin, 'aal1', :access), 'false,false,false,true,true,true');
SELECT pg_temp.expect('and cannot switch it off', pg_temp.policy(:admin, 'aal1', 'optional', 'off', 'off'), 'error 42501');
SELECT pg_temp.expect('off for instructors: the one they have still protects', pg_temp.as_user(:ina, 'aal1', :access), 'false,false,true,false,false,false');

-- 5. The list and the reset
SELECT pg_temp.expect('an instructor cannot read the list', pg_temp.as_user(:ina, 'aal2', :status), 'error 42501');
SELECT pg_temp.expect('the list', pg_temp.as_user(:admin, 'aal2', :status), 'admin/0/f ina/1/f pia/1/f');
SELECT pg_temp.expect('not even an admin calls the reset directly', has_function_privilege('authenticated', 'public.reset_two_step_login(uuid,uuid)', 'EXECUTE')::text, 'false');
INSERT INTO auth.sessions (id, user_id, created_at, updated_at) VALUES (gen_random_uuid(), :ina, now(), now()), (gen_random_uuid(), :pia, now(), now());
SELECT pg_temp.expect('reset', reset_two_step_login(:ina, :admin)::text, '1');
SELECT pg_temp.expect('logged out, and nobody else', (SELECT string_agg(user_id::text, ',') FROM auth.sessions WHERE user_id IN (:ina, :pia)), :pia);
SELECT pg_temp.expect('a second reset does nothing', reset_two_step_login(:ina, :admin)::text, '0');
SELECT pg_temp.expect('one row in the log', (SELECT count(*)::text FROM two_step_resets WHERE user_id = :ina AND reset_by = :admin), '1');
SELECT pg_temp.expect('the list after the reset', pg_temp.as_user(:admin, 'aal2', :status), 'admin/0/f ina/0/t pia/1/f');
SELECT pg_temp.expect('an instructor does not see the log', pg_temp.as_user(:ina, 'aal2', 'SELECT count(*)::text FROM two_step_resets'), '0');
SELECT pg_temp.expect('anon reads neither', concat(has_table_privilege('anon', 'public.two_step_policy', 'SELECT'), has_table_privilege('anon', 'public.two_step_resets', 'SELECT')), 'ff');
DELETE FROM auth.users WHERE id = :admin;
SELECT pg_temp.expect('the log survives the admin', (SELECT count(*)::text FROM two_step_resets WHERE user_id = :ina AND reset_by IS NULL), '1');
ROLLBACK;
