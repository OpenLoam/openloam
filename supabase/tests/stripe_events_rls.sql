-- SQL test for stripe_events (migration 20261209120000).
-- Runs locally against `supabase start` (never against production):
--   docker exec -i supabase_db_<project_id> psql -U postgres -v ON_ERROR_STOP=1 -X < supabase/tests/stripe_events_rls.sql
-- Everything happens in a transaction that is rolled back. pg_temp.run_as() gives 'n=<row count>' or
-- 'fel <SQLSTATE>: <text>' for the chosen role (anon or a signed-in user).
--
-- Expected: anon is denied (42501), participants and instructors get 0 rows, admin reads the row,
-- none of them (not even admin) can write. service_role writes; event_id is unique and the CHECK applies.

BEGIN;

INSERT INTO auth.users (id, email, instance_id, aud, role)
VALUES
  ('a0000000-0000-4000-8000-000000000001', 'admin@test.invalid',     '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated'),
  ('a0000000-0000-4000-8000-000000000002', 'instr@test.invalid',     '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated'),
  ('a0000000-0000-4000-8000-000000000004', 'deltagare@test.invalid', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated');

INSERT INTO public.profiles (id, email)
SELECT id, email FROM auth.users WHERE email LIKE '%@test.invalid'
ON CONFLICT (id) DO NOTHING;

UPDATE public.profiles SET is_admin = true      WHERE id = 'a0000000-0000-4000-8000-000000000001';
UPDATE public.profiles SET is_instructor = true WHERE id = 'a0000000-0000-4000-8000-000000000002';

CREATE FUNCTION pg_temp.run_as(p_role text, p_uid uuid, p_sql text) RETURNS text
LANGUAGE plpgsql AS $$
DECLARE n int;
BEGIN
  PERFORM set_config('request.jwt.claims',
    CASE WHEN p_uid IS NULL THEN '' ELSE json_build_object('sub', p_uid, 'role', p_role)::text END, true);
  EXECUTE format('SET LOCAL ROLE %I', p_role);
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
GRANT ALL ON FUNCTION pg_temp.run_as(text, uuid, text) TO PUBLIC;

CREATE FUNCTION pg_temp.expect(p_label text, p_got text, p_want text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  IF p_got NOT LIKE p_want THEN
    RAISE EXCEPTION '% — expected "%", got "%"', p_label, p_got, p_want;
  END IF;
  RAISE NOTICE 'OK % (%)', p_label, p_got;
END $$;

INSERT INTO public.stripe_events (event_id, type, livemode, result) VALUES ('evt_test1', 'checkout.session.completed', false, 'processed');

DO $$
DECLARE
  v_admin uuid := 'a0000000-0000-4000-8000-000000000001';
  v_instr uuid := 'a0000000-0000-4000-8000-000000000002';
  v_part  uuid := 'a0000000-0000-4000-8000-000000000004';
  v_sel   text := 'SELECT 1 FROM public.stripe_events';
  v_ins   text := 'INSERT INTO public.stripe_events (event_id, type, livemode) VALUES (''evt_x'', ''t'', false)';
  v_upd   text := 'UPDATE public.stripe_events SET result = ''processed''';
  v_del   text := 'DELETE FROM public.stripe_events';
BEGIN
  PERFORM pg_temp.expect('1a anon is denied SELECT', pg_temp.run_as('anon', NULL, v_sel), 'fel 42501%');
  PERFORM pg_temp.expect('1b participant sees no rows', pg_temp.run_as('authenticated', v_part, v_sel), 'n=0');
  PERFORM pg_temp.expect('1c instructor sees no rows', pg_temp.run_as('authenticated', v_instr, v_sel), 'n=0');
  PERFORM pg_temp.expect('1d admin sees the row', pg_temp.run_as('authenticated', v_admin, v_sel), 'n=1');

  PERFORM pg_temp.expect('2a anon is denied INSERT', pg_temp.run_as('anon', NULL, v_ins), 'fel 42501%');
  PERFORM pg_temp.expect('2b anon is denied UPDATE', pg_temp.run_as('anon', NULL, v_upd), 'fel 42501%');
  PERFORM pg_temp.expect('2c anon is denied DELETE', pg_temp.run_as('anon', NULL, v_del), 'fel 42501%');
  PERFORM pg_temp.expect('2d participant is denied INSERT', pg_temp.run_as('authenticated', v_part, v_ins), 'fel 42501%');
  PERFORM pg_temp.expect('2e instructor is denied UPDATE', pg_temp.run_as('authenticated', v_instr, v_upd), 'fel 42501%');
  PERFORM pg_temp.expect('2f admin is denied INSERT', pg_temp.run_as('authenticated', v_admin, v_ins), 'fel 42501%');
  PERFORM pg_temp.expect('2g admin is denied UPDATE', pg_temp.run_as('authenticated', v_admin, v_upd), 'fel 42501%');
  PERFORM pg_temp.expect('2h admin is denied DELETE', pg_temp.run_as('authenticated', v_admin, v_del), 'fel 42501%');
  PERFORM pg_temp.expect('2i admin is denied TRUNCATE', pg_temp.run_as('authenticated', v_admin, 'TRUNCATE public.stripe_events'), 'fel 42501%');

  IF (SELECT count(*) FROM public.stripe_events) <> 1 THEN
    RAISE EXCEPTION '3a the row changed or disappeared';
  END IF;
  RAISE NOTICE 'OK 3a the row remains';

  -- service_role: writes, a duplicate is denied, ON CONFLICT DO NOTHING gives 0 rows (the atomic claim)
  PERFORM pg_temp.expect('4a service_role INSERT', pg_temp.run_as('service_role', NULL, v_ins), 'n=1');
  PERFORM pg_temp.expect('4b duplicate event_id is denied', pg_temp.run_as('service_role', NULL, v_ins), 'fel 23505%');
  PERFORM pg_temp.expect('4c ON CONFLICT DO NOTHING gives 0 rows',
    pg_temp.run_as('service_role', NULL, v_ins || ' ON CONFLICT (event_id) DO NOTHING'), 'n=0');
  PERFORM pg_temp.expect('4d an invalid result is denied',
    pg_temp.run_as('service_role', NULL, 'UPDATE public.stripe_events SET result = ''nope'''), 'fel 23514%');
  PERFORM pg_temp.expect('4e an invalid event_id is denied',
    pg_temp.run_as('service_role', NULL, 'INSERT INTO public.stripe_events (event_id, type, livemode) VALUES (''x'', ''t'', false)'), 'fel 23514%');
  PERFORM pg_temp.expect('4f an invalid account is denied',
    pg_temp.run_as('service_role', NULL, 'INSERT INTO public.stripe_events (event_id, type, livemode, account) VALUES (''evt_y'', ''t'', false, ''bad'')'), 'fel 23514%');
  PERFORM pg_temp.expect('4g service_role UPDATE (error -> processing)',
    pg_temp.run_as('service_role', NULL, 'UPDATE public.stripe_events SET result = ''processing'' WHERE event_id = ''evt_x'''), 'n=1');
  PERFORM pg_temp.expect('4g2 service_role UPDATE of the refunded payment',
    pg_temp.run_as('service_role', NULL, 'UPDATE public.stripe_events SET payment_intent_id = ''pi_x'' WHERE event_id = ''evt_x'''), 'n=1');
  PERFORM pg_temp.expect('4h service_role DELETE (rensning)',
    pg_temp.run_as('service_role', NULL, 'DELETE FROM public.stripe_events WHERE received_at < now() + interval ''1 day'''), 'n=2');
END $$;

ROLLBACK;
