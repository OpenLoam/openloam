-- SQL test for the instructor role's schema (migration 20261127100000).
-- Runs locally against `supabase start` (never against production):
--   docker exec -i supabase_db_<project_id> psql -U postgres -v ON_ERROR_STOP=1 -X < supabase/tests/utbildarroll_schema.sql
-- Everything happens in a transaction that is rolled back. Every check prints "OK ..."
-- (NOTICE) or raises an error that stops the script.
--
-- Roles: as in PostgREST, `SET LOCAL ROLE authenticated` + JWT claims with sub.
-- The protective triggers are tested here as postgres (RLS does not apply) with claims set —
-- auth.uid() reads the claims, so the trigger sees a signed-in instructor. The RLS policies
-- for instructors are tested in utbildarroll_rls.sql.

BEGIN;

-- ── Setup (as postgres) ─────────────────────────────────────────────────────
INSERT INTO auth.users (id, email, instance_id, aud, role)
VALUES
  ('a0000000-0000-4000-8000-000000000001', 'admin@test.invalid',   '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated'),
  ('a0000000-0000-4000-8000-000000000002', 'instr@test.invalid',   '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated'),
  ('a0000000-0000-4000-8000-000000000003', 'deltagare@test.invalid','00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated');

-- The profiles are created by handle_new_user; make sure they exist.
INSERT INTO public.profiles (id, email)
SELECT id, email FROM auth.users WHERE email LIKE '%@test.invalid'
ON CONFLICT (id) DO NOTHING;

-- Service role/SQL Editor (auth.uid() IS NULL) may set the roles directly.
UPDATE public.profiles SET is_admin = true      WHERE id = 'a0000000-0000-4000-8000-000000000001';
UPDATE public.profiles SET is_instructor = true WHERE id = 'a0000000-0000-4000-8000-000000000002';

INSERT INTO public.courses (id, title, slug, is_free, price_cents, currency)
VALUES ('c0000000-0000-4000-8000-000000000001', 'Admins kurs', 'test-admins-kurs', false, 9900, 'SEK');
INSERT INTO public.course_instructors (course_id, user_id)
VALUES ('c0000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000002');

-- Helper function: run SQL as a user and expect error/ok.
CREATE FUNCTION pg_temp.as_user(p_uid uuid, p_sql text) RETURNS text
LANGUAGE plpgsql AS $$
BEGIN
  PERFORM set_config('request.jwt.claims',
    json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  BEGIN
    EXECUTE p_sql;
    RESET ROLE;
    RETURN 'ok';
  EXCEPTION WHEN OTHERS THEN
    RESET ROLE;
    RETURN 'fel ' || SQLSTATE || ': ' || SQLERRM;
  END;
END $$;
GRANT ALL ON FUNCTION pg_temp.as_user(uuid, text) TO PUBLIC;

-- ── Kontroller ──────────────────────────────────────────────────────────────
DO $$
DECLARE
  v_admin uuid := 'a0000000-0000-4000-8000-000000000001';
  v_instr uuid := 'a0000000-0000-4000-8000-000000000002';
  v_part  uuid := 'a0000000-0000-4000-8000-000000000003';
  v_course uuid := 'c0000000-0000-4000-8000-000000000001';
  r text; n int; b boolean;
BEGIN
  -- 1. A participant cannot set is_instructor via UPDATE (column privilege missing)
  r := pg_temp.as_user(v_part, format('UPDATE public.profiles SET is_instructor = true WHERE id = %L', v_part));
  IF r NOT LIKE 'fel 42501%' THEN RAISE EXCEPTION '1 participant UPDATE is_instructor should be denied: %', r; END IF;
  RAISE NOTICE 'OK 1 participant is denied UPDATE is_instructor (%)', r;

  -- 2. A participant cannot call set_instructor
  r := pg_temp.as_user(v_part, format('SELECT public.set_instructor(%L, true)', v_part));
  IF r NOT LIKE 'fel 42501%' THEN RAISE EXCEPTION '2 set_instructor should be denied to a participant: %', r; END IF;
  RAISE NOTICE 'OK 2 participant is denied set_instructor (%)', r;

  -- 3. An instructor cannot make themselves admin or (if the column privilege existed) change is_instructor
  r := pg_temp.as_user(v_instr, format('UPDATE public.profiles SET is_admin = true WHERE id = %L', v_instr));
  IF r NOT LIKE 'fel 42501%' THEN RAISE EXCEPTION '3a instructor is_admin should be denied: %', r; END IF;
  r := pg_temp.as_user(v_instr, format('SELECT public.set_instructor(%L, false)', v_instr));
  IF r NOT LIKE 'fel 42501%' THEN RAISE EXCEPTION '3b instructor set_instructor should be denied: %', r; END IF;
  RAISE NOTICE 'OK 3 instructor is denied is_admin and set_instructor';

  -- 3c. The trigger also stops when the column privilege is bypassed (superuser role with claims set)
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_part, 'role', 'authenticated')::text, true);
  BEGIN
    UPDATE public.profiles SET is_instructor = true WHERE id = v_part;
    RAISE EXCEPTION '3c the trigger let is_instructor through';
  EXCEPTION WHEN insufficient_privilege THEN
    RAISE NOTICE 'OK 3c the trigger denies an is_instructor change by a non-admin (42501)';
  END;
  BEGIN
    UPDATE public.profiles SET is_admin = true WHERE id = v_part;
    RAISE EXCEPTION '3d the trigger let is_admin through';
  EXCEPTION WHEN insufficient_privilege THEN
    RAISE NOTICE 'OK 3d the trigger denies an is_admin change by a non-admin (42501)';
  END;
  PERFORM set_config('request.jwt.claims', '', true);

  -- 4. An instructor cannot change price/free/Discord on their course
  -- The protection is tested directly against the trigger, with RLS bypassed (postgres), so that it
  -- does not depend on the policies (they are tested in utbildarroll_rls.sql).
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_instr, 'role', 'authenticated')::text, true);
  BEGIN
    UPDATE public.courses SET price_cents = 100 WHERE id = v_course;
    RAISE EXCEPTION '4b price should be denied to an instructor';
  EXCEPTION WHEN insufficient_privilege THEN
    RAISE NOTICE 'OK 4b instructor is denied price_cents (42501)';
  END;
  BEGIN
    UPDATE public.courses SET is_free = true WHERE id = v_course;
    RAISE EXCEPTION '4c is_free should be denied to an instructor';
  EXCEPTION WHEN insufficient_privilege THEN
    RAISE NOTICE 'OK 4c instructor is denied is_free (42501)';
  END;
  BEGIN
    UPDATE public.courses SET discord_category_id = 'x' WHERE id = v_course;
    RAISE EXCEPTION '4d discord_category_id should be denied to an instructor';
  EXCEPTION WHEN insufficient_privilege THEN
    RAISE NOTICE 'OK 4d instructor is denied discord_category_id (42501)';
  END;
  -- ...but may change other things (title)
  UPDATE public.courses SET title = 'Ny titel' WHERE id = v_course;
  RAISE NOTICE 'OK 4e instructor may change the title';

  -- 5. The creator trigger: an instructor who creates a course ends up in course_instructors,
  --    and protected columns are forced to defaults on INSERT.
  INSERT INTO public.courses (id, title, slug, is_free, price_cents, currency, coaching_price_cents, discord_category_id)
  VALUES ('c0000000-0000-4000-8000-000000000002', 'Utbildarens kurs', 'test-utbildarens-kurs', false, 5000, 'EUR', 700, 'abc');
  PERFORM set_config('request.jwt.claims', '', true);
  SELECT count(*) INTO n FROM public.course_instructors
   WHERE course_id = 'c0000000-0000-4000-8000-000000000002' AND user_id = v_instr;
  IF n <> 1 THEN RAISE EXCEPTION '5a skaparen saknas i course_instructors'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.courses WHERE id = 'c0000000-0000-4000-8000-000000000002'
                 AND is_free AND price_cents = 0 AND currency = 'SEK'
                 AND coaching_price_cents = 0 AND discord_category_id IS NULL) THEN
    RAISE EXCEPTION '5b protected columns were not forced to defaults on INSERT';
  END IF;
  RAISE NOTICE 'OK 5 the instructor''s course gives a link and forces defaults';

  -- 5c. An admin who creates a course does not become instructor; nor does service role (without uid).
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_admin, 'role', 'authenticated')::text, true);
  INSERT INTO public.courses (id, title, slug, is_free, price_cents)
  VALUES ('c0000000-0000-4000-8000-000000000003', 'Admins andra kurs', 'test-admins-andra', false, 12300);
  PERFORM set_config('request.jwt.claims', '', true);
  INSERT INTO public.courses (id, title, slug) VALUES ('c0000000-0000-4000-8000-000000000004', 'Service-kurs', 'test-service');
  SELECT count(*) INTO n FROM public.course_instructors
   WHERE course_id IN ('c0000000-0000-4000-8000-000000000003', 'c0000000-0000-4000-8000-000000000004');
  IF n <> 0 THEN RAISE EXCEPTION '5c admin/service should not become instructor (%)', n; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.courses WHERE id = 'c0000000-0000-4000-8000-000000000003' AND price_cents = 12300 AND NOT is_free) THEN
    RAISE EXCEPTION '5d admin should be able to set the price on INSERT';
  END IF;
  RAISE NOTICE 'OK 5c-d admin/service do not become instructor; admin can set the price';

  -- 6. Admin may change the price (UPDATE) and use set_instructor
  r := pg_temp.as_user(v_admin, format('UPDATE public.courses SET price_cents = 100 WHERE id = %L', v_course));
  IF r <> 'ok' THEN RAISE EXCEPTION '6a admin should be allowed to change the price: %', r; END IF;
  r := pg_temp.as_user(v_admin, format('SELECT public.set_instructor(%L, true)', v_part));
  IF r <> 'ok' THEN RAISE EXCEPTION '6b admin should be allowed to call set_instructor: %', r; END IF;
  SELECT is_instructor INTO b FROM public.profiles WHERE id = v_part;
  IF NOT b THEN RAISE EXCEPTION '6c set_instructor did not set the flag'; END IF;
  r := pg_temp.as_user(v_admin, format('SELECT public.set_instructor(%L, false)', v_part));
  SELECT is_instructor INTO b FROM public.profiles WHERE id = v_part;
  IF b THEN RAISE EXCEPTION '6d set_instructor(false) did not remove the flag'; END IF;
  RAISE NOTICE 'OK 6 admin can change the price and grant/revoke the instructor role';

  -- 7. Helper functions
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_instr, 'role', 'authenticated')::text, true);
  IF NOT public.is_instructor() THEN RAISE EXCEPTION '7a is_instructor() should be true for an instructor'; END IF;
  IF NOT public.owns_course(v_course) THEN RAISE EXCEPTION '7b owns_course borde vara true'; END IF;
  IF public.owns_course('c0000000-0000-4000-8000-000000000003') THEN RAISE EXCEPTION '7c owns_course should be false for someone else''s course'; END IF;
  IF cardinality(public.my_course_ids()) <> 2 THEN RAISE EXCEPTION '7d my_course_ids borde ge 2 kurser'; END IF;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_part, 'role', 'authenticated')::text, true);
  IF public.is_instructor() OR public.owns_course(v_course) OR cardinality(public.my_course_ids()) <> 0 THEN
    RAISE EXCEPTION '7e a participant should not be an instructor/own courses';
  END IF;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_admin, 'role', 'authenticated')::text, true);
  IF NOT public.is_instructor() THEN RAISE EXCEPTION '7f is_instructor() inkluderar admin'; END IF;
  PERFORM set_config('request.jwt.claims', '', true);
  IF public.is_instructor() OR public.owns_course(v_course) THEN RAISE EXCEPTION '7g without uid everything should be false'; END IF;
  -- 7h. Revoked instructor: the links remain but give no access; a new role ⇒ access again
  UPDATE public.profiles SET is_instructor = false WHERE id = v_instr;   -- as service (uid NULL)
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_instr, 'role', 'authenticated')::text, true);
  IF cardinality(public.my_course_ids()) <> 0 OR public.owns_course(v_course) THEN
    RAISE EXCEPTION '7h a revoked instructor should get no courses';
  END IF;
  PERFORM set_config('request.jwt.claims', '', true);
  IF (SELECT count(*) FROM public.course_instructors WHERE user_id = v_instr) <> 2 THEN
    RAISE EXCEPTION '7i the links should remain after a revoked role';
  END IF;
  UPDATE public.profiles SET is_instructor = true WHERE id = v_instr;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_instr, 'role', 'authenticated')::text, true);
  IF cardinality(public.my_course_ids()) <> 2 OR NOT public.owns_course(v_course) THEN
    RAISE EXCEPTION '7j access should come back when the role is granted again';
  END IF;
  PERFORM set_config('request.jwt.claims', '', true);
  RAISE NOTICE 'OK 7 the helper functions (incl. revoked instructor)';

  -- 8. RLS on course_instructors
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_instr, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  SELECT count(*) INTO n FROM public.course_instructors;
  RESET ROLE;
  IF n <> 2 THEN RAISE EXCEPTION '8a instructor should see their 2 rows, saw %', n; END IF;

  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_part, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  SELECT count(*) INTO n FROM public.course_instructors;
  RESET ROLE;
  IF n <> 0 THEN RAISE EXCEPTION '8b participant should see 0 rows, saw %', n; END IF;

  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_admin, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  SELECT count(*) INTO n FROM public.course_instructors;
  RESET ROLE;
  IF n <> 2 THEN RAISE EXCEPTION '8c admin should see all rows (2), saw %', n; END IF;

  -- Instructors cannot add/remove links (neither their own nor others')
  r := pg_temp.as_user(v_instr, format('INSERT INTO public.course_instructors (course_id, user_id) VALUES (%L, %L)',
        'c0000000-0000-4000-8000-000000000003', v_instr));
  IF r NOT LIKE 'fel 42501%' THEN RAISE EXCEPTION '8d instructor should be denied INSERT: %', r; END IF;
  r := pg_temp.as_user(v_instr, format('DELETE FROM public.course_instructors WHERE user_id = %L', v_instr));
  PERFORM set_config('request.jwt.claims', '', true);
  SELECT count(*) INTO n FROM public.course_instructors WHERE user_id = v_instr;
  IF n <> 2 THEN RAISE EXCEPTION '8e instructor was allowed to remove their links (% left)', n; END IF;
  r := pg_temp.as_user(v_admin, format('INSERT INTO public.course_instructors (course_id, user_id) VALUES (%L, %L)',
        'c0000000-0000-4000-8000-000000000003', v_part));
  IF r <> 'ok' THEN RAISE EXCEPTION '8f admin should be allowed to add a link: %', r; END IF;
  r := pg_temp.as_user(v_admin, format('DELETE FROM public.course_instructors WHERE user_id = %L', v_part));
  IF r <> 'ok' THEN RAISE EXCEPTION '8g admin should be allowed to remove a link: %', r; END IF;
  RAISE NOTICE 'OK 8 RLS on course_instructors (instructors see theirs, admin everything, only admin writes)';

  -- 9. Anon sees nothing and cannot write
  SET LOCAL ROLE anon;
  BEGIN
    PERFORM 1 FROM public.course_instructors;
    RESET ROLE;
    RAISE EXCEPTION '9a anon should be denied SELECT on course_instructors';
  EXCEPTION WHEN insufficient_privilege THEN
    RESET ROLE;
    RAISE NOTICE 'OK 9a anon is denied SELECT (42501)';
  END;
  -- 9b. anon may not run the helper functions
  FOREACH r IN ARRAY ARRAY['SELECT public.is_instructor()', 'SELECT public.my_course_ids()',
      'SELECT public.owns_course(gen_random_uuid())',
      'SELECT public.set_instructor(gen_random_uuid(), true)'] LOOP
    SET LOCAL ROLE anon;
    BEGIN
      EXECUTE r;
      RESET ROLE;
      RAISE EXCEPTION '9b anon should be denied: %', r;
    EXCEPTION WHEN insufficient_privilege THEN
      RESET ROLE;
    END;
  END LOOP;
  RAISE NOTICE 'OK 9b anon is denied the helper functions';

  -- 10. profiles.role is gone and make_admin works (service) but is denied when signed in
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='profiles' AND column_name='role') THEN
    RAISE EXCEPTION '10a profiles.role should have been removed';
  END IF;
  PERFORM set_config('request.jwt.claims', '', true);
  PERFORM public.make_admin('deltagare@test.invalid');
  IF NOT (SELECT is_admin FROM public.profiles WHERE id = v_part) THEN RAISE EXCEPTION '10b make_admin did not set is_admin'; END IF;
  r := pg_temp.as_user(v_part, 'SELECT public.make_admin(''instr@test.invalid'')');
  IF r NOT LIKE 'fel 42501%' THEN RAISE EXCEPTION '10c make_admin should be denied when signed in: %', r; END IF;
  RAISE NOTICE 'OK 10 role removed, make_admin behaviour unchanged';

  -- 11. The protective functions have the right privileges (no anon/authenticated/PUBLIC execute)
  IF has_function_privilege('anon', 'public.set_instructor(uuid,boolean)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.is_instructor()', 'EXECUTE')
     OR has_function_privilege('anon', 'public.my_course_ids()', 'EXECUTE')
     OR has_function_privilege('anon', 'public.owns_course(uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION '11a anon has execute on a helper function';
  END IF;
  RAISE NOTICE 'OK 11 grants';
END $$;

ROLLBACK;
