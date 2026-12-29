-- SQL test for admin_private_settings (migration 20261228120000).
--   npm run test:db -- --container <container> admin_private_settings
BEGIN;
INSERT INTO auth.users (id, email) VALUES ('a0000000-0000-4000-8000-000000000001', 'p1@test.invalid'), ('a0000000-0000-4000-8000-000000000002', 'p2@test.invalid');
INSERT INTO public.profiles (id, email) SELECT id, email FROM auth.users WHERE email LIKE 'p_@test.invalid' ON CONFLICT (id) DO NOTHING;
UPDATE public.profiles SET is_admin = true WHERE email = 'p1@test.invalid';
UPDATE public.profiles SET is_instructor = true WHERE email = 'p2@test.invalid';
INSERT INTO public.admin_private_settings (key, value) VALUES ('admin_email', 'admin@example.com') ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value;

-- p_n: 0 = visitor, 1 = admin, 2 = instructor, 9 = service_role
CREATE FUNCTION pg_temp.run(p_n int, p_sql text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE n int; ro text := CASE p_n WHEN 0 THEN 'anon' WHEN 9 THEN 'service_role' ELSE 'authenticated' END;
BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('role', ro, 'sub', CASE WHEN p_n IN (1, 2) THEN 'a0000000-0000-4000-8000-00000000000' || p_n END)::text, true);
  EXECUTE 'SET LOCAL ROLE ' || ro;
  BEGIN EXECUTE p_sql; GET DIAGNOSTICS n = ROW_COUNT; RESET ROLE; RETURN 'n=' || n;
  EXCEPTION WHEN OTHERS THEN RESET ROLE; RETURN SQLSTATE; END;
END $$;
CREATE FUNCTION pg_temp.expect(p_name text, p_got text, p_want text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF p_got IS DISTINCT FROM p_want THEN RAISE EXCEPTION 'FAIL %: got %, wanted %', p_name, p_got, p_want; END IF;
  RAISE NOTICE 'OK %', p_name;
END $$;

DO $$
DECLARE
  sel text := $q$SELECT 1 FROM public.admin_private_settings WHERE key = 'admin_email'$q$;
  upd text := $q$UPDATE public.admin_private_settings SET value = 'x@example.com'$q$;
  ins text := $q$INSERT INTO public.admin_private_settings (key, value) VALUES ('%s', '1') ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value$q$;
BEGIN
  PERFORM pg_temp.expect('a visitor cannot read', pg_temp.run(0, sel), '42501');
  PERFORM pg_temp.expect('an instructor sees nothing', pg_temp.run(2, sel), 'n=0');
  PERFORM pg_temp.expect('nor changes anything', pg_temp.run(2, upd), 'n=0');
  PERFORM pg_temp.expect('nor adds anything', pg_temp.run(2, format(ins, 'discord_admin_channel_id')), '42501');
  PERFORM pg_temp.expect('admin reads', pg_temp.run(1, sel), 'n=1');
  PERFORM pg_temp.expect('admin saves', pg_temp.run(1, format(ins, 'admin_email')), 'n=1');
  PERFORM pg_temp.expect('the edge functions read', pg_temp.run(9, sel), 'n=1');
  PERFORM pg_temp.expect('other keys do not belong here', pg_temp.run(1, format(ins, 'site_name')), '23514');
  PERFORM pg_temp.expect('the address cannot be saved in the public table',
    pg_temp.run(1, $q$INSERT INTO public.admin_settings (key, value) VALUES ('admin_email', 'x')$q$), '23514');
END $$;
ROLLBACK;
