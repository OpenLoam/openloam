-- SQL test for migration 20261227140000: the welcome mail once per enrolment, the event confirmation once
-- per sign-up and at most ten a day per person, and nobody can reset the markers for themselves.
-- Runs locally with `npm run test:db` (supabase/README.md), never against production.
-- Everything happens in a transaction that is rolled back. Each check prints "OK ..." or raises.
BEGIN;

CREATE FUNCTION pg_temp.expect(p_what text, p_got text, p_want text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF p_got IS DISTINCT FROM p_want THEN RAISE EXCEPTION 'FAIL %: got %, want %', p_what, p_got, p_want; END IF;
  RAISE NOTICE 'OK %', p_what;
END $$;
CREATE FUNCTION pg_temp.as_user(p_n int, p_sql text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE n int; r text;
BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('sub', 'a0000000-0000-4000-8000-00000000000' || p_n, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  BEGIN EXECUTE p_sql; GET DIAGNOSTICS n = ROW_COUNT; r := 'n=' || n;
  EXCEPTION WHEN OTHERS THEN r := 'error ' || SQLSTATE; END;
  RESET ROLE; PERFORM set_config('request.jwt.claims', '', true); RETURN r;
END $$;
-- The same call as claimWelcomeEmail() in _shared/mailClaim.ts.
CREATE FUNCTION pg_temp.claim_welcome(p_n int) RETURNS text LANGUAGE plpgsql AS $$
DECLARE n int;
BEGIN
  SET LOCAL ROLE service_role;
  UPDATE public.enrollments SET welcome_email_sent_at = now()
   WHERE user_id = ('a0000000-0000-4000-8000-00000000000' || p_n)::uuid
     AND payment_status IN ('free', 'paid', 'invoiced') AND welcome_email_sent_at IS NULL;
  GET DIAGNOSTICS n = ROW_COUNT; RESET ROLE; RETURN 'n=' || n;
END $$;
-- Signs up as the participant and asks for the confirmation as the edge function does.
CREATE FUNCTION pg_temp.claim(p_n int, p_day int) RETURNS text LANGUAGE plpgsql AS $$
DECLARE r text;
BEGIN
  SET LOCAL ROLE service_role;
  SELECT public.claim_event_confirmation(id) INTO r FROM public.event_signups
   WHERE user_id = ('a0000000-0000-4000-8000-00000000000' || p_n)::uuid AND event_date = current_date + 7 * p_day - 6;
  RESET ROLE; RETURN r;
END $$;
CREATE FUNCTION pg_temp.sign_up(p_n int, p_day int) RETURNS text LANGUAGE sql AS $$
  SELECT pg_temp.as_user(p_n, format('INSERT INTO public.event_signups (event_id, event_date, user_id, created_at)
    VALUES (''e0000000-0000-4000-8000-000000000001'', current_date + 7 * %s - 6, auth.uid(), now() + interval ''1 year'')', p_day)) $$;
CREATE FUNCTION pg_temp.cancel(p_n int, p_day int) RETURNS text LANGUAGE sql AS $$
  SELECT pg_temp.as_user(p_n, format('DELETE FROM public.event_signups WHERE event_date = current_date + 7 * %s - 6', p_day)) $$;

INSERT INTO auth.users (id, email, instance_id, aud, role)
SELECT ('a0000000-0000-4000-8000-00000000000' || n)::uuid, 'u' || n || '@test.invalid', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated'
  FROM generate_series(1, 3) n;
INSERT INTO public.profiles (id, email) SELECT id, email FROM auth.users WHERE email LIKE '%@test.invalid' ON CONFLICT (id) DO NOTHING;
INSERT INTO public.courses (id, title, slug, is_free, is_published) VALUES ('c0000000-0000-4000-8000-000000000001', 'K1', 'once-k1', true, true);
INSERT INTO public.cohorts (id, course_id, name, start_date) VALUES ('d0000000-0000-4000-8000-000000000001', 'c0000000-0000-4000-8000-000000000001', 'O1', current_date);
-- Held every week from tomorrow; p_day below is the number of the date.
INSERT INTO public.events (id, title, event_type, recurrence_rule, start_time, is_published, price_type)
VALUES ('e0000000-0000-4000-8000-000000000001', 'E1', 'recurring', 'weekly', now() + interval '1 day', true, 'free');

-- ── Welcome mail ─────────────────────────────────────────────────────────────
\set enrol 'INSERT INTO public.enrollments (user_id, course_id, cohort_id) VALUES (auth.uid(), ''c0000000-0000-4000-8000-000000000001'', ''d0000000-0000-4000-8000-000000000001'')'
SELECT pg_temp.expect('the participant enrols', pg_temp.as_user(1, :'enrol'), 'n=1');
SELECT pg_temp.expect('the first welcome mail is claimed', pg_temp.claim_welcome(1), 'n=1');
SELECT pg_temp.expect('there is no second one', pg_temp.claim_welcome(1), 'n=0');
SELECT pg_temp.expect('the participant cannot clear the marker', pg_temp.as_user(1, 'UPDATE public.enrollments SET welcome_email_sent_at = NULL'), 'n=0');
SELECT pg_temp.expect('nor delete the enrolment', pg_temp.as_user(1, 'DELETE FROM public.enrollments'), 'n=0');
SELECT pg_temp.expect('nor enrol again', pg_temp.as_user(1, :'enrol'), 'error 23505');
SELECT pg_temp.expect('still no second one', pg_temp.claim_welcome(1), 'n=0');
SELECT pg_temp.expect('someone else enrols', pg_temp.as_user(2, :'enrol'), 'n=1');
UPDATE public.enrollments SET payment_status = 'refunded' WHERE user_id = 'a0000000-0000-4000-8000-000000000002';
SELECT pg_temp.expect('an inactive enrolment gets no mail', pg_temp.claim_welcome(2), 'n=0');

-- ── Event confirmation ───────────────────────────────────────────────────────
SELECT pg_temp.expect('the participant signs up', pg_temp.sign_up(1, 1), 'n=1');
SELECT pg_temp.expect('the confirmation is claimed', pg_temp.claim(1, 1), 'claimed');
SELECT pg_temp.expect('only once', pg_temp.claim(1, 1), 'already_sent');
SELECT pg_temp.expect('the participant cannot clear the marker', pg_temp.as_user(1, 'UPDATE public.event_signups SET confirmation_sent_at = NULL'), 'n=0');
SELECT pg_temp.expect('a cancelled sign-up', pg_temp.cancel(1, 1), 'n=1');
SELECT pg_temp.expect('made again', pg_temp.sign_up(1, 1), 'n=1');
SELECT pg_temp.expect('is confirmed again', pg_temp.claim(1, 1), 'claimed');

-- The claim is released after a failed send, but the attempt counts: 3 so far, 7 more to the limit.
UPDATE public.event_signups SET confirmation_sent_at = NULL WHERE user_id = 'a0000000-0000-4000-8000-000000000001';
SELECT pg_temp.expect('a released claim can be claimed again', pg_temp.claim(1, 1), 'claimed');
SELECT pg_temp.expect('sign-up ' || d, pg_temp.sign_up(1, d) || ' ' || pg_temp.claim(1, d), 'n=1 claimed') FROM generate_series(2, 8) d;
SELECT pg_temp.expect('over the limit the sign-up is saved', pg_temp.sign_up(1, 9), 'n=1');
SELECT pg_temp.expect('without a confirmation', pg_temp.claim(1, 9), 'limit');
SELECT pg_temp.expect('cancelling and signing up again does not help', pg_temp.cancel(1, 1) || ' ' || pg_temp.sign_up(1, 1) || ' ' || pg_temp.claim(1, 1), 'n=1 n=1 limit');
SELECT pg_temp.expect('the limit is per person', pg_temp.sign_up(3, 1) || ' ' || pg_temp.claim(3, 1), 'n=1 claimed');
UPDATE public.event_confirmation_sends SET sent_at = now() - interval '25 hours' WHERE user_id = 'a0000000-0000-4000-8000-000000000001';
SELECT pg_temp.expect('the next day it is open again', pg_temp.claim(1, 9), 'claimed');

-- The nightly job, run with the command it is scheduled with. Person 1 has ten old rows and a fresh one, person 3 a fresh one.
SELECT pg_temp.expect('the cleanup is scheduled once', (SELECT string_agg(schedule || ' ' || active, ',') FROM cron.job WHERE jobname = 'event-confirmation-sends-prune'), '50 3 * * * true');
SELECT pg_temp.expect('before the cleanup', (SELECT count(*)::text FROM public.event_confirmation_sends), '12');
DO $$ BEGIN EXECUTE (SELECT command FROM cron.job WHERE jobname = 'event-confirmation-sends-prune'); END $$;
SELECT pg_temp.expect('old rows are removed and fresh ones kept',
  (SELECT string_agg(right(user_id::text, 1), ',' ORDER BY user_id) FROM public.event_confirmation_sends WHERE sent_at > now() - interval '1 day')
  || ' of ' || (SELECT count(*) FROM public.event_confirmation_sends), '1,3 of 2');

UPDATE public.event_signups SET payment_status = 'pending', confirmation_sent_at = NULL WHERE user_id = 'a0000000-0000-4000-8000-000000000003';
SELECT pg_temp.expect('an unpaid sign-up is not confirmed', pg_temp.claim(3, 1), 'already_sent');

-- ── Access ───────────────────────────────────────────────────────────────────
SELECT pg_temp.expect('participants cannot read the send log', pg_temp.as_user(1, 'SELECT * FROM public.event_confirmation_sends'), 'error 42501');
SELECT pg_temp.expect('nor delete from it', pg_temp.as_user(1, 'DELETE FROM public.event_confirmation_sends'), 'error 42501');
SELECT pg_temp.expect('nor claim', pg_temp.as_user(1, 'SELECT public.claim_event_confirmation(gen_random_uuid())'), 'error 42501');
SELECT pg_temp.expect('anon has no access',
  (has_table_privilege('anon', 'public.event_confirmation_sends', 'SELECT')
   OR has_function_privilege('anon', 'public.claim_event_confirmation(uuid)', 'EXECUTE'))::text, 'false');

DELETE FROM auth.users WHERE id = 'a0000000-0000-4000-8000-000000000001';
SELECT pg_temp.expect('the send log goes with the account', (SELECT count(*)::text FROM public.event_confirmation_sends), '1');
ROLLBACK;
