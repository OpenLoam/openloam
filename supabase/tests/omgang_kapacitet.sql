-- SQL test for capacity on course cohorts (migration 20261201110000).
-- Runs locally against `supabase start` (never against production):
--   docker exec -i supabase_db_<project_id> psql -U postgres -v ON_ERROR_STOP=1 -X < supabase/tests/omgang_kapacitet.sql
-- Everything happens in a transaction that is rolled back. Every check prints "OK ..."
-- (NOTICE) or raises an error that stops the script.
--
-- People: admin, participants 1-4. Course cF (free, published) with cohort F (max 2) and
-- cohort G (no cap); course cU (unpublished) with one cohort.

BEGIN;

INSERT INTO auth.users (id, email, instance_id, aud, role)
VALUES
  ('a0000000-0000-4000-8000-000000000001', 'admin@test.invalid', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated'),
  ('a0000000-0000-4000-8000-000000000011', 'p1@test.invalid',    '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated'),
  ('a0000000-0000-4000-8000-000000000012', 'p2@test.invalid',    '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated'),
  ('a0000000-0000-4000-8000-000000000013', 'p3@test.invalid',    '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated'),
  ('a0000000-0000-4000-8000-000000000014', 'p4@test.invalid',    '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated');

INSERT INTO public.profiles (id, email)
SELECT id, email FROM auth.users WHERE email LIKE '%@test.invalid'
ON CONFLICT (id) DO NOTHING;
UPDATE public.profiles SET is_admin = true WHERE id = 'a0000000-0000-4000-8000-000000000001';

INSERT INTO public.courses (id, title, slug, is_published, is_free) VALUES
  ('c0000000-0000-4000-8000-00000000000f', 'Kurs F', 'test-kurs-f', true, true),
  ('c0000000-0000-4000-8000-0000000000a1', 'Kurs U', 'test-kurs-u', false, true);
INSERT INTO public.cohorts (id, course_id, name, start_date, is_default, max_participants) VALUES
  ('f0000000-0000-4000-8000-00000000000f', 'c0000000-0000-4000-8000-00000000000f', 'Omgång F', current_date, true, 2),
  ('f0000000-0000-4000-8000-000000000010', 'c0000000-0000-4000-8000-00000000000f', 'Omgång G', current_date, false, NULL),
  ('f0000000-0000-4000-8000-0000000000a1', 'c0000000-0000-4000-8000-0000000000a1', 'Omgång U', current_date, true, 5);

-- Two filled seats (as postgres: auth.role() is missing, the trigger still applies) + a pending payment
INSERT INTO public.enrollments (user_id, course_id, cohort_id, payment_status) VALUES
  ('a0000000-0000-4000-8000-000000000011', 'c0000000-0000-4000-8000-00000000000f', 'f0000000-0000-4000-8000-00000000000f', 'free'),
  ('a0000000-0000-4000-8000-000000000012', 'c0000000-0000-4000-8000-00000000000f', 'f0000000-0000-4000-8000-00000000000f', 'free'),
  ('a0000000-0000-4000-8000-000000000013', 'c0000000-0000-4000-8000-00000000000f', 'f0000000-0000-4000-8000-00000000000f', 'pending');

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

-- Same as as_user but as service_role (edge function/webhook: JWT claim role = service_role)
CREATE FUNCTION pg_temp.as_service(p_sql text) RETURNS text
LANGUAGE plpgsql AS $$
DECLARE n int;
BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('role', 'service_role')::text, true);
  SET LOCAL ROLE service_role;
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
GRANT ALL ON FUNCTION pg_temp.as_service(text) TO PUBLIC;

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
  v_hint text;
  v_admin uuid := 'a0000000-0000-4000-8000-000000000001';
  p1 uuid := 'a0000000-0000-4000-8000-000000000011';
  p2 uuid := 'a0000000-0000-4000-8000-000000000012';
  p3 uuid := 'a0000000-0000-4000-8000-000000000013';
  p4 uuid := 'a0000000-0000-4000-8000-000000000014';
  cF uuid := 'c0000000-0000-4000-8000-00000000000f';
  cU uuid := 'c0000000-0000-4000-8000-0000000000a1';
  hF uuid := 'f0000000-0000-4000-8000-00000000000f';
  hG uuid := 'f0000000-0000-4000-8000-000000000010';
BEGIN
  -- ── 1. RPC get_cohort_seats ───────────────────────────────────────────────
  PERFORM pg_temp.expect('1a anon sees max 2 and 2 taken (pending not counted)',
    pg_temp.as_anon(format('SELECT 1 FROM public.get_cohort_seats(%L) WHERE cohort_id = %L AND max_participants = 2 AND taken = 2', cF, hF)), 'n=1');
  PERFORM pg_temp.expect('1b a cohort without a cap is not returned (sales must not be derivable)',
    pg_temp.as_anon(format('SELECT 1 FROM public.get_cohort_seats(%L) WHERE cohort_id = %L', cF, hG)), 'n=0');
  PERFORM pg_temp.expect('1c participant 3 (own row pending) sees the same count as everyone',
    pg_temp.as_user(p3, format('SELECT 1 FROM public.get_cohort_seats(%L) WHERE cohort_id = %L AND taken = 2', cF, hF)), 'n=1');
  PERFORM pg_temp.expect('1d an unpublished course gives no rows',
    pg_temp.as_anon(format('SELECT 1 FROM public.get_cohort_seats(%L)', cU)), 'n=0');

  -- ── 2. A full cohort denies free enrollment ──────────────────────────────
  PERFORM pg_temp.expect('2a self-enrollment in a full cohort is denied (cohort_full)',
    pg_temp.as_user(p4, format($q$INSERT INTO public.enrollments (user_id, course_id, cohort_id) VALUES (%L, %L, %L)$q$, p4, cF, hF)), 'fel P0001%');
  BEGIN
    INSERT INTO public.enrollments (user_id, course_id, cohort_id, payment_status) VALUES (p4, cF, hF, 'free');
    RAISE EXCEPTION '2b borde ha nekats';
  EXCEPTION WHEN SQLSTATE 'P0001' THEN
    GET STACKED DIAGNOSTICS v_hint = PG_EXCEPTION_HINT;
    IF v_hint IS DISTINCT FROM 'cohort_full' THEN RAISE EXCEPTION '2b wrong hint: %', v_hint; END IF;
    RAISE NOTICE 'OK 2b hint = cohort_full';
  END;
  PERFORM pg_temp.expect('2c free enrollment via service_role is denied too (e.g. freebie)',
    pg_temp.as_service(format($q$INSERT INTO public.enrollments (user_id, course_id, cohort_id, payment_status) VALUES (%L, %L, %L, 'free')$q$, p4, cF, hF)), 'fel P0001%');
  PERFORM pg_temp.expect('2d enrollment in a cohort without a cap works',
    pg_temp.as_user(p4, format($q$INSERT INTO public.enrollments (user_id, course_id, cohort_id) VALUES (%L, %L, %L)$q$, p4, cF, hG)), 'n=1');

  -- ── 3. A row that is already active takes no new seat ────────────────────
  PERFORM pg_temp.expect('3a free → paid in the same cohort when full is allowed',
    pg_temp.as_service(format($q$UPDATE public.enrollments SET payment_status = 'paid' WHERE user_id = %L AND course_id = %L$q$, p2, cF)), 'n=1');
  PERFORM pg_temp.expect('3b pending ⇒ free (not paid) is denied when full, even as service_role',
    pg_temp.as_service(format($q$UPDATE public.enrollments SET payment_status = 'free' WHERE user_id = %L AND course_id = %L$q$, p3, cF)), 'fel P0001%');

  -- ── 4. The webhook never loses a payment ───────────────────────────────
  PERFORM pg_temp.expect('4a pending ⇒ paid via service_role is let through despite a full cohort',
    pg_temp.as_service(format($q$UPDATE public.enrollments SET payment_status = 'paid' WHERE user_id = %L AND course_id = %L$q$, p3, cF)), 'n=1');
  PERFORM pg_temp.expect('4b the cohort is now overbooked (3 of 2) and the RPC shows it',
    pg_temp.as_anon(format('SELECT 1 FROM public.get_cohort_seats(%L) WHERE cohort_id = %L AND taken = 3', cF, hF)), 'n=1');

  -- ── 5. Restore (restore_enrollment) ─────────────────────────────────────
  PERFORM pg_temp.expect('5a admin removes participant 1',
    pg_temp.as_user(v_admin, format('SELECT public.remove_enrollment(%L, %L)', cF, p1)), 'n=1');
  PERFORM pg_temp.expect('5b removed is not counted (2 taken left)',
    pg_temp.as_anon(format('SELECT 1 FROM public.get_cohort_seats(%L) WHERE cohort_id = %L AND taken = 2', cF, hF)), 'n=1');
  PERFORM pg_temp.expect('5c restore is denied when the cohort is full (cohort_full)',
    pg_temp.as_user(v_admin, format('SELECT public.restore_enrollment(%L, %L)', cF, p1)), 'fel P0001%');
  IF (SELECT payment_status FROM public.enrollments WHERE user_id = p1 AND course_id = cF) <> 'removed' THEN
    RAISE EXCEPTION '5d the row should still be removed after a denied restore';
  END IF;
  RAISE NOTICE 'OK 5d the row remains as removed';
  UPDATE public.cohorts SET max_participants = 3 WHERE id = hF;
  PERFORM pg_temp.expect('5e restore works when the cap has been raised',
    pg_temp.as_user(v_admin, format('SELECT public.restore_enrollment(%L, %L)', cF, p1)), 'n=1');

  -- ── 5b. Foreign cohort ──────────────────────────────────────────
  PERFORM pg_temp.expect('5g cohort from another course is denied (cohort_mismatch)',
    pg_temp.as_service(format($q$INSERT INTO public.enrollments (user_id, course_id, cohort_id, payment_status) VALUES (%L, %L, %L, 'free')$q$, v_admin, cF, 'f0000000-0000-4000-8000-0000000000a1')), 'fel P0001%');
  PERFORM pg_temp.expect('5h cohort_id is NOT NULL (a NULL cohort cannot occur)',
    pg_temp.as_service(format($q$INSERT INTO public.enrollments (user_id, course_id, cohort_id, payment_status) VALUES (%L, %L, NULL, 'paid')$q$, v_admin, cF)), 'fel 23502%');

  -- ── 6. Moves between cohorts and grants ──────────────────────────────────
  PERFORM pg_temp.expect('6a moving an active row to a full cohort is denied',
    pg_temp.as_service(format('UPDATE public.enrollments SET cohort_id = %L WHERE user_id = %L AND course_id = %L', hF, p4, cF)), 'fel P0001%');
  IF has_function_privilege('anon', 'public.enforce_cohort_capacity()', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.enforce_cohort_capacity()', 'EXECUTE') THEN
    RAISE EXCEPTION '6b anon/authenticated have execute on the trigger function';
  END IF;
  IF NOT has_function_privilege('anon', 'public.get_cohort_seats(uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION '6c anon lacks execute on get_cohort_seats';
  END IF;
  RAISE NOTICE 'OK 6 grants';
END $$;

-- ── 7. Seat reservation for pending ─────────────────────────────────────────
-- Course cR (published, free) with cohort R (max 2) and cohort R2 (max 2). Users p5-p8.
INSERT INTO auth.users (id, email, instance_id, aud, role)
SELECT ('a0000000-0000-4000-8000-0000000000' || n)::uuid, 'p' || (n::int - 10) || '@test.invalid',
       '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated'
FROM unnest(ARRAY['15','16','17','18']) AS n;
INSERT INTO public.profiles (id, email)
SELECT id, email FROM auth.users WHERE email IN ('p5@test.invalid','p6@test.invalid','p7@test.invalid','p8@test.invalid')
ON CONFLICT (id) DO NOTHING;
INSERT INTO public.courses (id, title, slug, is_published, is_free)
VALUES ('c0000000-0000-4000-8000-0000000000b1', 'Kurs R', 'test-kurs-r', true, true);
INSERT INTO public.cohorts (id, course_id, name, start_date, is_default, max_participants) VALUES
  ('f0000000-0000-4000-8000-0000000000b1', 'c0000000-0000-4000-8000-0000000000b1', 'Omgång R',  current_date, true,  2),
  ('f0000000-0000-4000-8000-0000000000b2', 'c0000000-0000-4000-8000-0000000000b1', 'Omgång R2', current_date, false, 2);
INSERT INTO public.enrollments (user_id, course_id, cohort_id, payment_status)
VALUES ('a0000000-0000-4000-8000-000000000011', 'c0000000-0000-4000-8000-0000000000b1', 'f0000000-0000-4000-8000-0000000000b1', 'free');

DO $$
DECLARE
  p1 uuid := 'a0000000-0000-4000-8000-000000000011';
  p5 uuid := 'a0000000-0000-4000-8000-000000000015';
  p6 uuid := 'a0000000-0000-4000-8000-000000000016';
  p7 uuid := 'a0000000-0000-4000-8000-000000000017';
  p8 uuid := 'a0000000-0000-4000-8000-000000000018';
  cR uuid := 'c0000000-0000-4000-8000-0000000000b1';
  hR uuid := 'f0000000-0000-4000-8000-0000000000b1';
  hR2 uuid := 'f0000000-0000-4000-8000-0000000000b2';
  cF uuid := 'c0000000-0000-4000-8000-00000000000f';
  v_hint text;
BEGIN
  PERFORM pg_temp.expect('7a p5 reserves the last seat (1 of 2 taken)',
    pg_temp.as_service(format($q$SELECT public.reserve_cohort_seat(%L, %L, %L, 'course', now() + interval '35 minutes')$q$, p5, cR, hR)), 'n=1');
  PERFORM pg_temp.expect('7b the reservation takes a seat: the RPC shows 2 taken',
    pg_temp.as_anon(format('SELECT 1 FROM public.get_cohort_seats(%L) WHERE cohort_id = %L AND taken = 2', cR, hR)), 'n=1');
  PERFORM pg_temp.expect('7c p6 is denied (full because of p5''s reservation)',
    pg_temp.as_service(format($q$SELECT public.reserve_cohort_seat(%L, %L, %L, 'course', now() + interval '35 minutes')$q$, p6, cR, hR)), 'fel P0001%');
  BEGIN
    PERFORM public.reserve_cohort_seat(p6, cR, hR, 'course', now() + interval '35 minutes');
    RAISE EXCEPTION '7d borde ha nekats';
  EXCEPTION WHEN SQLSTATE 'P0001' THEN
    GET STACKED DIAGNOSTICS v_hint = PG_EXCEPTION_HINT;
    IF v_hint IS DISTINCT FROM 'cohort_full' THEN RAISE EXCEPTION '7d wrong hint: %', v_hint; END IF;
    RAISE NOTICE 'OK 7d hint = cohort_full';
  END;
  PERFORM pg_temp.expect('7e p5 can renew their own reservation (own row not counted twice)',
    pg_temp.as_service(format($q$SELECT public.reserve_cohort_seat(%L, %L, %L, 'course', now() + interval '35 minutes')$q$, p5, cR, hR)), 'n=1');

  UPDATE public.enrollments SET seat_reserved_until = now() - interval '1 minute' WHERE user_id = p5 AND course_id = cR;
  PERFORM pg_temp.expect('7f an expired reservation takes no seat (1 taken)',
    pg_temp.as_anon(format('SELECT 1 FROM public.get_cohort_seats(%L) WHERE cohort_id = %L AND taken = 1', cR, hR)), 'n=1');
  PERFORM pg_temp.expect('7g p6 gets the seat when p5''s reservation has expired',
    pg_temp.as_service(format($q$SELECT public.reserve_cohort_seat(%L, %L, %L, 'course', now() + interval '35 minutes')$q$, p6, cR, hR)), 'n=1');

  PERFORM pg_temp.expect('7h p5 pays after the reservation expired: the webhook does not lose the payment',
    pg_temp.as_service(format($q$UPDATE public.enrollments SET payment_status = 'paid' WHERE user_id = %L AND course_id = %L$q$, p5, cR)), 'n=1');
  IF (SELECT seat_reserved_until FROM public.enrollments WHERE user_id = p5 AND course_id = cR) IS NOT NULL THEN
    RAISE EXCEPTION '7i the reservation should be cleared when the row becomes paid';
  END IF;
  RAISE NOTICE 'OK 7i the reservation cleared on paid';

  -- Paid after an own reservation is counted once
  PERFORM pg_temp.expect('7j p7 reserves in cohort R2',
    pg_temp.as_service(format($q$SELECT public.reserve_cohort_seat(%L, %L, %L, 'course', now() + interval '35 minutes')$q$, p7, cR, hR2)), 'n=1');
  PERFORM pg_temp.expect('7k p7 betalar sin reservation',
    pg_temp.as_service(format($q$UPDATE public.enrollments SET payment_status = 'paid' WHERE user_id = %L AND course_id = %L$q$, p7, cR)), 'n=1');
  PERFORM pg_temp.expect('7l paid after a reservation is counted once (1 taken)',
    pg_temp.as_anon(format('SELECT 1 FROM public.get_cohort_seats(%L) WHERE cohort_id = %L AND taken = 1', cR, hR2)), 'n=1');

  -- Users cannot set the reservation themselves
  PERFORM pg_temp.expect('7m self-enrollment with seat_reserved_until is let through but the value is cleared',
    pg_temp.as_user(p8, format($q$INSERT INTO public.enrollments (user_id, course_id, cohort_id, seat_reserved_until) VALUES (%L, %L, %L, now() + interval '1 day')$q$, p8, cR, hR2)), 'n=1');
  IF (SELECT seat_reserved_until FROM public.enrollments WHERE user_id = p8 AND course_id = cR) IS NOT NULL THEN
    RAISE EXCEPTION '7n the user got to keep seat_reserved_until';
  END IF;
  RAISE NOTICE 'OK 7n seat_reserved_until cleared for free';
  PERFORM pg_temp.expect('7o users cannot change the reservation on their row',
    pg_temp.as_user(p6, format($q$UPDATE public.enrollments SET seat_reserved_until = now() + interval '1 day' WHERE user_id = %L$q$, p6)), 'n=0');

  -- Foreign cohort and grants
  PERFORM pg_temp.expect('7p a reservation with a cohort from another course is denied',
    pg_temp.as_service(format($q$SELECT public.reserve_cohort_seat(%L, %L, %L, 'course', now() + interval '35 minutes')$q$, p8, cF, hR)), 'fel P0001%');
  IF has_function_privilege('anon', 'public.reserve_cohort_seat(uuid,uuid,uuid,text,timestamptz)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.reserve_cohort_seat(uuid,uuid,uuid,text,timestamptz)', 'EXECUTE')
     OR has_function_privilege('anon', 'public._cohort_seats_taken(uuid,uuid)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public._cohort_seats_taken(uuid,uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION '7q anon/authenticated have execute on the reservation functions';
  END IF;
  IF NOT has_function_privilege('service_role', 'public.reserve_cohort_seat(uuid,uuid,uuid,text,timestamptz)', 'EXECUTE') THEN
    RAISE EXCEPTION '7r service_role lacks execute on reserve_cohort_seat';
  END IF;
  RAISE NOTICE 'OK 7 grants';
END $$;

-- ── 8. Own reservation, long reservation ─────────────────────────────────────
INSERT INTO public.courses (id, title, slug, is_published, is_free)
VALUES ('c0000000-0000-4000-8000-0000000000c1', 'Kurs S', 'test-kurs-s', true, true);
INSERT INTO public.cohorts (id, course_id, name, start_date, is_default, max_participants)
VALUES ('f0000000-0000-4000-8000-0000000000c1', 'c0000000-0000-4000-8000-0000000000c1', 'Omgång S', current_date, true, 1);

DO $$
DECLARE
  p1 uuid := 'a0000000-0000-4000-8000-000000000011';
  p5 uuid := 'a0000000-0000-4000-8000-000000000015';
  cS uuid := 'c0000000-0000-4000-8000-0000000000c1';
  hS uuid := 'f0000000-0000-4000-8000-0000000000c1';
BEGIN
  PERFORM pg_temp.expect('8a p1 reserves the only seat',
    pg_temp.as_service(format($q$SELECT public.reserve_cohort_seat(%L, %L, %L, 'course', now() + interval '35 minutes')$q$, p1, cS, hS)), 'n=1');
  PERFORM pg_temp.expect('8b the buyer is not blocked by their own reservation (taken = 0 for p1)',
    pg_temp.as_user(p1, format('SELECT 1 FROM public.get_cohort_seats(%L) WHERE cohort_id = %L AND taken = 0', cS, hS)), 'n=1');
  PERFORM pg_temp.expect('8c other users and anon see the seat as taken (taken = 1)',
    pg_temp.as_user(p5, format('SELECT 1 FROM public.get_cohort_seats(%L) WHERE cohort_id = %L AND taken = 1', cS, hS)), 'n=1');
  PERFORM pg_temp.expect('8d anon sees taken = 1',
    pg_temp.as_anon(format('SELECT 1 FROM public.get_cohort_seats(%L) WHERE cohort_id = %L AND taken = 1', cS, hS)), 'n=1');
  -- Delayed payment: the webhook extends the reservation on the pending row
  PERFORM pg_temp.expect('8e the webhook extends the reservation by 14 days',
    pg_temp.as_service(format($q$UPDATE public.enrollments SET seat_reserved_until = now() + interval '14 days' WHERE user_id = %L AND course_id = %L AND payment_status = 'pending'$q$, p1, cS)), 'n=1');
  IF NOT EXISTS (SELECT 1 FROM public.enrollments WHERE user_id = p1 AND course_id = cS
                 AND payment_status = 'pending' AND seat_reserved_until > now() + interval '13 days') THEN
    RAISE EXCEPTION '8f the trigger did not keep the long reservation on pending';
  END IF;
  RAISE NOTICE 'OK 8f long reservation remains on pending';
  PERFORM pg_temp.expect('8g p5 is still denied (the seat is held)',
    pg_temp.as_service(format($q$SELECT public.reserve_cohort_seat(%L, %L, %L, 'course', now() + interval '35 minutes')$q$, p5, cS, hS)), 'fel P0001%');
END $$;

ROLLBACK;
