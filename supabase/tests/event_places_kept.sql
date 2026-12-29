-- SQL test for the migration 20261229160000: a paid sign-up from stripe-webhook is saved also when the event is full,
-- and a refunded buyer can sign up again when the event has become free.
-- Runs locally with `npm run test:db` (supabase/README.md), never against production.
-- Everything happens in a transaction that is rolled back. Each check prints "OK ..." or raises.

BEGIN;

INSERT INTO auth.users (id, email, instance_id, aud, role)
SELECT ('b0000000-0000-4000-8000-00000000000' || n)::uuid, 'place' || n || '@test.invalid',
       '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated'
FROM generate_series(1, 4) n;
INSERT INTO public.profiles (id, email)
SELECT id, email FROM auth.users WHERE email LIKE 'place%@test.invalid' ON CONFLICT (id) DO NOTHING;
-- 1 = admin, 2 = buyer, 3 = someone else, 4 = takes the last place
UPDATE public.profiles SET is_admin = true WHERE id = 'b0000000-0000-4000-8000-000000000001';

CREATE FUNCTION pg_temp.person(n int) RETURNS uuid LANGUAGE sql AS $$ SELECT ('b0000000-0000-4000-8000-00000000000' || n)::uuid $$;
CREATE FUNCTION pg_temp.day(p_in interval DEFAULT '7 days') RETURNS date LANGUAGE sql AS $$ SELECT ((now() + p_in) AT TIME ZONE 'Europe/Stockholm')::date $$;
-- An event with a refunded purchase by person 2.
CREATE FUNCTION pg_temp.refunded_event(p_price text, p_max int DEFAULT NULL, p_published boolean DEFAULT true, p_in interval DEFAULT '7 days')
RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE v uuid; x text := 'cs_711_' || gen_random_uuid();
BEGIN
  PERFORM set_config('request.jwt.claims', '', true);
  INSERT INTO public.events (title, event_type, start_time, is_published, price_type, price_cents, max_participants)
  VALUES ('Test 711', 'single', now() + p_in, p_published, p_price, CASE WHEN p_price = 'paid' THEN 10000 END, p_max) RETURNING id INTO v;
  INSERT INTO public.event_signups (event_id, event_date, user_id, payment_status, amount_paid_cents, stripe_session_id, withdrawal_consent_at, withdrawal_consent_version, created_at)
  VALUES (v, pg_temp.day(p_in), pg_temp.person(2), 'refunded', 10000, x, now() - interval '3 days', 'v1', now() - interval '3 days');
  INSERT INTO public.payments (user_id, amount_cents, currency, purchase_type, status, stripe_session_id)
  VALUES (pg_temp.person(2), 10000, 'SEK', 'event', 'refunded', x);
  RETURN v;
END $$;
-- as_client(role, person, statement): the first column of the first row, the number of rows, or 'error:<hint or code>'.
CREATE FUNCTION pg_temp.as_client(p_role text, p_n int, p_sql text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v text; n int; v_state text; v_hint text;
BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('sub', pg_temp.person(p_n), 'role', p_role)::text, true);
  BEGIN
    EXECUTE format('SET LOCAL ROLE %I', p_role);
    IF p_sql ILIKE 'SELECT%' THEN EXECUTE p_sql INTO v; ELSE EXECUTE p_sql; GET DIAGNOSTICS n = ROW_COUNT; v := n::text; END IF;
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT;
    v := 'error:' || COALESCE(NULLIF(v_hint, ''), v_state);
  END;
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', '', true);
  RETURN v;
END $$;
CREATE FUNCTION pg_temp.expect(p_what text, p_got text, p_want text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF p_got IS DISTINCT FROM p_want THEN RAISE EXCEPTION 'FAIL: %: %, expected %', p_what, p_got, p_want; END IF;
  RAISE NOTICE 'OK %: %', p_what, p_want;
END $$;
CREATE FUNCTION pg_temp.again(p_n int, p_event uuid, p_in interval DEFAULT '7 days', p_role text DEFAULT 'authenticated') RETURNS text LANGUAGE sql AS $$
  SELECT pg_temp.as_client(p_role, p_n, format('SELECT public.sign_up_again(%L, %L)', p_event, pg_temp.day(p_in))) $$;

-- ── 1. A paid sign-up is saved although the event is full or over ──────
DO $$
DECLARE e uuid; p text; ins text;
BEGIN
  e := pg_temp.refunded_event('paid', 1);
  DELETE FROM public.event_signups WHERE event_id = e;
  ins := 'INSERT INTO public.event_signups (event_id, event_date, user_id, payment_status, stripe_session_id, amount_paid_cents) VALUES (%L, %L, %L, %L, %L, %s)';
  PERFORM pg_temp.expect('the last place', pg_temp.as_client('service_role', 1, format(ins, e, pg_temp.day(), pg_temp.person(4), 'paid', 'cs_709_a', 10000)), '1');
  PERFORM pg_temp.expect('a new checkout when it is full', pg_temp.as_client('service_role', 1, format(ins, e, pg_temp.day(), pg_temp.person(2), 'pending', 'cs_709_b', 0)), 'error:event_full');
  PERFORM pg_temp.expect('paid without a session when it is full', pg_temp.as_client('service_role', 1, format(ins, e, pg_temp.day(), pg_temp.person(2), 'paid', NULL, 0)), 'error:event_full');
  PERFORM pg_temp.expect('a delayed payment when it is full', pg_temp.as_client('service_role', 1, format(ins, e, pg_temp.day(), pg_temp.person(2), 'paid', 'cs_709_c', 10000)), '1');
  PERFORM pg_temp.expect('admin sees both', pg_temp.as_client('authenticated', 1, format('SELECT count(*) FROM public.event_signups WHERE event_id = %L AND payment_status = %L', e, 'paid')), '2');
  UPDATE public.events SET price_type = 'free', price_cents = NULL WHERE id = e;
  PERFORM pg_temp.expect('a participant cannot do the same', pg_temp.as_client('authenticated', 3, format(ins, e, pg_temp.day(), pg_temp.person(3), 'paid', 'cs_709_d', 0)), 'error:event_full');
  UPDATE public.events SET max_participants = NULL WHERE id = e;
  PERFORM pg_temp.expect('nor with room left', pg_temp.as_client('authenticated', 3, format(ins, e, pg_temp.day(), pg_temp.person(3), 'paid', 'cs_709_d', 0)), 'error:42501');

  e := pg_temp.refunded_event('paid', NULL, true, '-2 days');
  PERFORM pg_temp.expect('a delayed payment after the event', pg_temp.as_client('service_role', 1, format(ins, e, pg_temp.day('-2 days'), pg_temp.person(4), 'paid', 'cs_709_e', 10000)), '1');
END $$;

-- ── 2. Signing up again, and cancelling ────────────────────────────────
DO $$
DECLARE e uuid; b public.event_signups; a public.event_signups; p text; del text;
BEGIN
  FOREACH p IN ARRAY ARRAY['free', 'donation'] LOOP
    e := pg_temp.refunded_event('paid', 1);
    SELECT * INTO b FROM public.event_signups WHERE event_id = e;
    PERFORM pg_temp.expect('the event still costs money', pg_temp.again(2, e), 'error:42501');
    UPDATE public.events SET price_type = p, price_cents = NULL WHERE id = e;
    PERFORM pg_temp.expect('someone else', pg_temp.again(3, e), 'false');
    PERFORM pg_temp.expect('an ordinary insert', pg_temp.as_client('authenticated', 2, format('INSERT INTO public.event_signups (event_id, event_date, user_id) VALUES (%L, %L, %L)', e, pg_temp.day(), pg_temp.person(2))), 'error:23505');
    SELECT * INTO a FROM public.event_signups WHERE event_id = e;
    IF a IS DISTINCT FROM b THEN RAISE EXCEPTION 'FAIL: changed by a refused attempt'; END IF;

    PERFORM pg_temp.expect('signs up again, now ' || p, pg_temp.again(2, e), 'true');
    SELECT * INTO a FROM public.event_signups WHERE event_id = e;
    IF (a.id, a.payment_status, a.amount_paid_cents, a.stripe_session_id, a.withdrawal_consent_at, a.confirmation_sent_at)
         IS DISTINCT FROM (b.id, 'paid', 0, NULL::text, NULL::timestamptz, NULL::timestamptz)
       OR jsonb_array_length(a.earlier_purchases) <> 1 OR a.earlier_purchases->0->>'stripe_session_id' <> b.stripe_session_id THEN
      RAISE EXCEPTION 'FAIL: the new sign-up: %', a;
    END IF;
    PERFORM pg_temp.expect('once is enough', pg_temp.again(2, e), 'false');
    PERFORM pg_temp.expect('it takes the last place', pg_temp.as_client('authenticated', 3, format('INSERT INTO public.event_signups (event_id, event_date, user_id) VALUES (%L, %L, %L)', e, pg_temp.day(), pg_temp.person(3))), 'error:event_full');
    PERFORM pg_temp.expect('the event is kept', pg_temp.as_client('authenticated', 1, format('DELETE FROM public.events WHERE id = %L', e)), 'error:has_purchases');
    PERFORM pg_temp.expect('its amount cannot be changed', pg_temp.as_client('authenticated', 1, format('UPDATE public.event_signups SET amount_paid_cents = 5 WHERE event_id = %L', e)), 'error:signup_purchased');
    PERFORM pg_temp.expect('nor by the buyer', pg_temp.as_client('authenticated', 2, format('UPDATE public.event_signups SET earlier_purchases = NULL WHERE event_id = %L', e)), '0');

    -- Cancelled: no row is deleted, the refunded purchase is back exactly as it was, and the place is free.
    del := format('DELETE FROM public.event_signups WHERE event_id = %L AND user_id = %L', e, pg_temp.person(2));
    PERFORM pg_temp.expect('someone else cancels it', pg_temp.as_client('authenticated', 3, del), '0');
    IF (SELECT payment_status FROM public.event_signups WHERE event_id = e) <> 'paid' THEN RAISE EXCEPTION 'FAIL: cancelled by someone else'; END IF;
    PERFORM pg_temp.expect('the buyer or admin cancels', pg_temp.as_client('authenticated', CASE p WHEN 'free' THEN 2 ELSE 1 END, del), '0');
    SELECT * INTO a FROM public.event_signups WHERE event_id = e;
    IF a IS DISTINCT FROM b THEN RAISE EXCEPTION 'FAIL: not restored: % -> %', b, a; END IF;
    PERFORM pg_temp.expect('the refunded purchase cannot be removed', pg_temp.as_client('authenticated', 2, del), 'error:signup_purchased');

    -- The place goes to someone else: the refunded buyer is refused, and nothing is lost.
    PERFORM pg_temp.expect('someone else takes the place', pg_temp.as_client('authenticated', 3, format('INSERT INTO public.event_signups (event_id, event_date, user_id) VALUES (%L, %L, %L)', e, pg_temp.day(), pg_temp.person(3))), '1');
    PERFORM pg_temp.expect('full', pg_temp.again(2, e), 'error:event_full');
    SELECT * INTO a FROM public.event_signups WHERE event_id = e AND user_id = pg_temp.person(2);
    IF a IS DISTINCT FROM b THEN RAISE EXCEPTION 'FAIL: lost when full'; END IF;
    RAISE NOTICE 'OK the refunded purchase is unchanged after everything (%)', p;
  END LOOP;

  e := pg_temp.refunded_event('free', NULL, false);
  PERFORM pg_temp.expect('an event that is not published', pg_temp.again(2, e), 'error:42501');
  e := pg_temp.refunded_event('free', NULL, true, '-2 days');
  PERFORM pg_temp.expect('an event that has been held', pg_temp.again(2, e, '-2 days'), 'error:event_ended');
  e := pg_temp.refunded_event('free');
  PERFORM pg_temp.expect('another date', pg_temp.again(2, e, '8 days'), 'false');
  PERFORM pg_temp.expect('without an account', pg_temp.as_client('anon', 2, format('SELECT public.sign_up_again(%L, %L)', e, pg_temp.day())), 'error:42501');
  UPDATE public.event_signups SET payment_status = 'pending' WHERE event_id = e;
  PERFORM pg_temp.expect('a payment under way', pg_temp.again(2, e), 'false');
END $$;

-- ── 3. Both together: a delayed payment arrives after the free sign-up ───────
DO $$
DECLARE e uuid := pg_temp.refunded_event('free'); a public.event_signups; upd text; old text;
BEGIN
  SELECT stripe_session_id INTO old FROM public.event_signups WHERE event_id = e;
  upd := format('UPDATE public.event_signups SET payment_status = %L, stripe_session_id = %L, amount_paid_cents = 10000 WHERE event_id = %L', 'paid', 'cs_711_late', e);
  PERFORM pg_temp.expect('signs up again', pg_temp.again(2, e), 'true');
  PERFORM pg_temp.expect('admin cannot make it a purchase', pg_temp.as_client('authenticated', 1, upd), 'error:signup_purchased');
  PERFORM pg_temp.expect('the webhook can', pg_temp.as_client('service_role', 1, upd), '1');
  SELECT * INTO a FROM public.event_signups WHERE event_id = e;
  IF a.earlier_purchases->0->>'stripe_session_id' IS DISTINCT FROM old THEN RAISE EXCEPTION 'FAIL: the refunded purchase is lost'; END IF;
  PERFORM pg_temp.expect('and then it is kept', pg_temp.as_client('authenticated', 2, format('DELETE FROM public.event_signups WHERE event_id = %L', e)), 'error:signup_purchased');

  -- The row went back to a refund when the second checkout was abandoned: the two steps in fulfil.ts.
  e := pg_temp.refunded_event('paid');
  PERFORM pg_temp.expect('refunded to pending', pg_temp.as_client('service_role', 1, format('UPDATE public.event_signups SET payment_status = %L, stripe_session_id = %L, amount_paid_cents = 0 WHERE event_id = %L AND payment_status = %L', 'pending', 'cs_709_f', e, 'refunded')), '1');
  PERFORM pg_temp.expect('pending to paid', pg_temp.as_client('service_role', 1, format('UPDATE public.event_signups SET payment_status = %L, stripe_session_id = %L, amount_paid_cents = 10000 WHERE event_id = %L AND payment_status IN (%L, %L)', 'paid', 'cs_709_f', e, 'pending', 'failed')), '1');
END $$;

ROLLBACK;
