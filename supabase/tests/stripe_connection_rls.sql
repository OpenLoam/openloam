-- SQL test for stripe_connection and payments.stripe_account_id (migration 20261207100000).
-- Runs locally against `supabase start` (never against production):
--   docker exec -i supabase_db_<project_id> psql -U postgres -v ON_ERROR_STOP=1 -X < supabase/tests/stripe_connection_rls.sql
-- Everything happens in a transaction that is rolled back. pg_temp.run_as() gives 'n=<row count>' or
-- 'fel <SQLSTATE>: <text>' for the chosen role (anon or a signed-in user).
--
-- Expected: anon is denied (42501), participants and instructors get 0 rows, admin reads the row,
-- none of them (not even admin) can write. service_role writes.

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

-- The migration creates the row; make sure of it anyway (idempotent).
INSERT INTO public.stripe_connection (id) VALUES (true) ON CONFLICT (id) DO NOTHING;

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

DO $$
DECLARE
  v_admin uuid := 'a0000000-0000-4000-8000-000000000001';
  v_instr uuid := 'a0000000-0000-4000-8000-000000000002';
  v_part  uuid := 'a0000000-0000-4000-8000-000000000004';
  v_sel   text := 'SELECT 1 FROM public.stripe_connection';
  v_ins   text := 'INSERT INTO public.stripe_connection (id) VALUES (false)';
  v_upd   text := 'UPDATE public.stripe_connection SET active = false';
  v_del   text := 'DELETE FROM public.stripe_connection';
BEGIN
  -- Reading
  PERFORM pg_temp.expect('1a anon is denied SELECT',
    pg_temp.run_as('anon', NULL, v_sel), 'fel 42501%');
  PERFORM pg_temp.expect('1b participant sees no rows',
    pg_temp.run_as('authenticated', v_part, v_sel), 'n=0');
  PERFORM pg_temp.expect('1c instructor sees no rows',
    pg_temp.run_as('authenticated', v_instr, v_sel), 'n=0');
  PERFORM pg_temp.expect('1d admin sees the row',
    pg_temp.run_as('authenticated', v_admin, v_sel), 'n=1');

  -- Writing: nobody except service_role (admin is denied at the privilege level, 42501)
  PERFORM pg_temp.expect('2a anon is denied INSERT',   pg_temp.run_as('anon', NULL, v_ins), 'fel 42501%');
  PERFORM pg_temp.expect('2b anon is denied UPDATE',   pg_temp.run_as('anon', NULL, v_upd), 'fel 42501%');
  PERFORM pg_temp.expect('2c anon is denied DELETE',   pg_temp.run_as('anon', NULL, v_del), 'fel 42501%');
  PERFORM pg_temp.expect('2d participant is denied INSERT', pg_temp.run_as('authenticated', v_part, v_ins), 'fel 42501%');
  PERFORM pg_temp.expect('2e participant is denied UPDATE', pg_temp.run_as('authenticated', v_part, v_upd), 'fel 42501%');
  PERFORM pg_temp.expect('2f instructor is denied INSERT', pg_temp.run_as('authenticated', v_instr, v_ins), 'fel 42501%');
  PERFORM pg_temp.expect('2g instructor is denied UPDATE', pg_temp.run_as('authenticated', v_instr, v_upd), 'fel 42501%');
  PERFORM pg_temp.expect('2h admin is denied INSERT', pg_temp.run_as('authenticated', v_admin, v_ins), 'fel 42501%');
  PERFORM pg_temp.expect('2i admin is denied UPDATE', pg_temp.run_as('authenticated', v_admin, v_upd), 'fel 42501%');
  PERFORM pg_temp.expect('2j admin is denied DELETE', pg_temp.run_as('authenticated', v_admin, v_del), 'fel 42501%');
  PERFORM pg_temp.expect('2k admin is denied TRUNCATE',
    pg_temp.run_as('authenticated', v_admin, 'TRUNCATE public.stripe_connection'), 'fel 42501%');

  -- The row is unchanged
  IF (SELECT count(*) FROM public.stripe_connection) <> 1 THEN
    RAISE EXCEPTION '3a the row changed or disappeared';
  END IF;
  RAISE NOTICE 'OK 3a single row remains';

  -- service_role writes, and the CHECK rules apply
  PERFORM pg_temp.expect('4a service_role UPDATE',
    pg_temp.run_as('service_role', NULL,
      'UPDATE public.stripe_connection SET status = ''connected'', account_id = ''acct_ABC123'', livemode = false'), 'n=1');
  PERFORM pg_temp.expect('4b connected requires account_id',
    pg_temp.run_as('service_role', NULL,
      'UPDATE public.stripe_connection SET account_id = NULL'), 'fel 23514%');
  PERFORM pg_temp.expect('4c an invalid account_id is denied',
    pg_temp.run_as('service_role', NULL,
      'UPDATE public.stripe_connection SET account_id = ''xyz'''), 'fel 23514%');
  PERFORM pg_temp.expect('4d only one row',
    pg_temp.run_as('service_role', NULL, 'INSERT INTO public.stripe_connection (id) VALUES (false)'), 'fel 23514%');
  PERFORM pg_temp.expect('4e active requires connected',
    pg_temp.run_as('service_role', NULL,
      'UPDATE public.stripe_connection SET status = ''disconnected'', account_id = NULL, livemode = NULL, active = true'), 'fel 23514%');

  -- payments.stripe_account_id: CHECK format; users cannot create/change payments
  PERFORM pg_temp.expect('5a an invalid payments.stripe_account_id is denied',
    pg_temp.run_as('service_role', NULL,
      format('INSERT INTO public.payments (user_id, amount_cents, stripe_account_id) VALUES (%L, 100, ''bad'')', v_part)), 'fel 23514%');
  PERFORM pg_temp.expect('5b service_role sets a valid id',
    pg_temp.run_as('service_role', NULL,
      format('INSERT INTO public.payments (user_id, amount_cents, stripe_account_id) VALUES (%L, 100, ''acct_ABC123'')', v_part)), 'n=1');
  PERFORM pg_temp.expect('5c participant cannot set stripe_account_id on their own row',
    pg_temp.run_as('authenticated', v_part, 'UPDATE public.payments SET stripe_account_id = ''acct_EVIL'''), 'n=0');
  PERFORM pg_temp.expect('5d participant cannot create a payment',
    pg_temp.run_as('authenticated', v_part,
      format('INSERT INTO public.payments (user_id, amount_cents, stripe_account_id) VALUES (%L, 100, ''acct_EVIL'')', v_part)), 'fel 42501%');
END $$;

ROLLBACK;
