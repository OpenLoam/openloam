-- SQL test for manually adding participants (migration 20261212100000).
-- Runs locally against `supabase start` (never against production):
--   docker exec -i supabase_db_<project_id> psql -U postgres -v ON_ERROR_STOP=1 -X < supabase/tests/enroll_participant.sql
-- Everything happens in a transaction that is rolled back.

BEGIN;

INSERT INTO auth.users (id, email, instance_id, aud, role)
SELECT ('a0000000-0000-4000-8000-0000000000' || lpad(i::text, 2, '0'))::uuid,
       'ep' || i || '@test.invalid', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated'
FROM generate_series(1, 9) i;

INSERT INTO public.profiles (id, email)
SELECT id, email FROM auth.users WHERE email LIKE 'ep%@test.invalid'
ON CONFLICT (id) DO NOTHING;
UPDATE public.profiles SET is_admin = true WHERE id = 'a0000000-0000-4000-8000-000000000001';

INSERT INTO public.courses (id, title, slug, is_published, is_free) VALUES
  ('c0000000-0000-4000-8000-0000000000e1', 'EP-kurs', 'test-ep-kurs', true, true);
-- Cohort S has room for two, cohort O is unlimited and closed for enrollment.
INSERT INTO public.cohorts (id, course_id, name, start_date, max_participants, enrollment_open) VALUES
  ('d0000000-0000-4000-8000-0000000000e1', 'c0000000-0000-4000-8000-0000000000e1', 'S', '2027-01-10', 2, true),
  ('d0000000-0000-4000-8000-0000000000e2', 'c0000000-0000-4000-8000-0000000000e1', 'O', '2027-01-10', NULL, false);

-- Existing rows: 3 active in O, 4 removed, 5 refunded, 6 pending with a live reservation, 7 expired pending.
INSERT INTO public.enrollments (user_id, course_id, cohort_id, payment_status, removed_at, status_before_removal, stripe_payment_intent_id, amount_paid_cents, seat_reserved_until) VALUES
  ('a0000000-0000-4000-8000-000000000003', 'c0000000-0000-4000-8000-0000000000e1', 'd0000000-0000-4000-8000-0000000000e2', 'free',     NULL,  NULL,  NULL,     0,     NULL),
  ('a0000000-0000-4000-8000-000000000004', 'c0000000-0000-4000-8000-0000000000e1', 'd0000000-0000-4000-8000-0000000000e2', 'removed',  now(), 'free', NULL,     0,     NULL),
  ('a0000000-0000-4000-8000-000000000005', 'c0000000-0000-4000-8000-0000000000e1', 'd0000000-0000-4000-8000-0000000000e2', 'refunded', NULL,  NULL,  'pi_old', 50000, NULL),
  ('a0000000-0000-4000-8000-000000000006', 'c0000000-0000-4000-8000-0000000000e1', 'd0000000-0000-4000-8000-0000000000e1', 'pending',  NULL,  NULL,  NULL,     0,     now() + interval '20 minutes'),
  ('a0000000-0000-4000-8000-000000000007', 'c0000000-0000-4000-8000-0000000000e1', 'd0000000-0000-4000-8000-0000000000e2', 'pending',  NULL,  NULL,  NULL,     0,     now() - interval '1 minute');

CREATE FUNCTION pg_temp.expect(p_label text, p_got text, p_want text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  IF p_got IS DISTINCT FROM p_want AND (p_got IS NULL OR p_got NOT LIKE p_want) THEN
    RAISE EXCEPTION '% — expected "%", got "%"', p_label, p_want, p_got;
  END IF;
  RAISE NOTICE 'OK % (%)', p_label, p_got;
END $$;

CREATE FUNCTION pg_temp.enroll(p_user text, p_cohort text) RETURNS text
LANGUAGE sql AS $$
  SELECT result FROM public.enroll_participant(p_user::uuid, p_cohort::uuid, 'a0000000-0000-4000-8000-000000000001');
$$;

CREATE FUNCTION pg_temp.as_user(p_uid uuid, p_sql text) RETURNS text
LANGUAGE plpgsql AS $$
DECLARE n int;
BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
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

DO $$
DECLARE
  s text := 'd0000000-0000-4000-8000-0000000000e1';
  o text := 'd0000000-0000-4000-8000-0000000000e2';
  r public.enrollments%ROWTYPE;
BEGIN
  -- New enrollment in a closed cohort.
  PERFORM pg_temp.expect('1a new participant in a closed cohort', pg_temp.enroll('a0000000-0000-4000-8000-000000000002', o), 'enrolled');
  SELECT * INTO r FROM public.enrollments WHERE user_id = 'a0000000-0000-4000-8000-000000000002';
  PERFORM pg_temp.expect('1b the row is free + manual + added_by',
    r.payment_status || '/' || r.source || '/' || r.added_by, 'free/manual/a0000000-0000-4000-8000-000000000001');

  PERFORM pg_temp.expect('2 active enrollment is not touched', pg_temp.enroll('a0000000-0000-4000-8000-000000000003', s), 'already_enrolled');
  PERFORM pg_temp.expect('2b ...and stays in its cohort',
    (SELECT cohort_id::text FROM public.enrollments WHERE user_id = 'a0000000-0000-4000-8000-000000000003'), o);
  PERFORM pg_temp.expect('3 removed is referred to Restore', pg_temp.enroll('a0000000-0000-4000-8000-000000000004', o), 'removed');
  PERFORM pg_temp.expect('4 live card purchase is not touched', pg_temp.enroll('a0000000-0000-4000-8000-000000000006', o), 'checkout_pending');

  -- Refunded is reactivated as free; the old purchase's fields are cleared.
  PERFORM pg_temp.expect('5a refunded is reactivated', pg_temp.enroll('a0000000-0000-4000-8000-000000000005', o), 'enrolled');
  SELECT * INTO r FROM public.enrollments WHERE user_id = 'a0000000-0000-4000-8000-000000000005';
  PERFORM pg_temp.expect('5b free, amount 0, no Stripe id',
    r.payment_status || '/' || r.amount_paid_cents || '/' || coalesce(r.stripe_payment_intent_id, '-'), 'free/0/-');

  -- Capacity in S (cap 2): 6 has a live reservation = 1 seat taken.
  PERFORM pg_temp.expect('6a expired pending moves to S (seat 2 of 2)', pg_temp.enroll('a0000000-0000-4000-8000-000000000007', s), 'enrolled');
  PERFORM pg_temp.expect('6b the next one in S is denied', pg_temp.enroll('a0000000-0000-4000-8000-000000000008', s), 'cohort_full');
  PERFORM pg_temp.expect('6c no row was created for the denied one', (SELECT count(*)::text FROM public.enrollments WHERE user_id = 'a0000000-0000-4000-8000-000000000008'), '0');

  PERFORM pg_temp.expect('7 unknown cohort', pg_temp.enroll('a0000000-0000-4000-8000-000000000009', 'd0000000-0000-4000-8000-0000000000ff'), 'no_cohort');

  -- Permissions: signed-in users cannot call the RPC or set source themselves.
  PERFORM pg_temp.expect('8a signed-in user may not run enroll_participant',
    pg_temp.as_user('a0000000-0000-4000-8000-000000000009',
      format('SELECT * FROM public.enroll_participant(%L, %L, %L)', 'a0000000-0000-4000-8000-000000000009', o, 'a0000000-0000-4000-8000-000000000009')),
    'fel 42501%');
  PERFORM pg_temp.expect('8b admin (signed in) may not run it directly either',
    pg_temp.as_user('a0000000-0000-4000-8000-000000000001',
      format('SELECT * FROM public.enroll_participant(%L, %L, %L)', 'a0000000-0000-4000-8000-000000000009', o, 'a0000000-0000-4000-8000-000000000001')),
    'fel 42501%');
  PERFORM pg_temp.expect('8c self-enrollment cannot pretend to be manual',
    pg_temp.as_user('a0000000-0000-4000-8000-000000000009',
      format('INSERT INTO public.enrollments (user_id, course_id, cohort_id, payment_status, source) VALUES (%L, %L, %L, ''free'', ''manual'')',
        'a0000000-0000-4000-8000-000000000009', 'c0000000-0000-4000-8000-0000000000e1', o)),
    'fel 42501%');
END $$;

ROLLBACK;
