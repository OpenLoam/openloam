-- SQL test for the migration 20261229110000: a sign-up that belongs to a purchase cannot be removed or changed
-- into something else, nor removed while a payment is under way. Free and donation sign-ups can be removed as before.
-- Runs locally with `npm run test:db` (supabase/README.md), never against production.
-- Everything happens in a transaction that is rolled back. Each check prints "OK ..." or raises.

BEGIN;

INSERT INTO auth.users (id, email, instance_id, aud, role)
SELECT ('a0000000-0000-4000-8000-00000000000' || n)::uuid, 'person' || n || '@test.invalid',
       '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated'
FROM generate_series(1, 4) n;
INSERT INTO public.profiles (id, email)
SELECT id, email FROM auth.users WHERE email LIKE 'person%@test.invalid' ON CONFLICT (id) DO NOTHING;
-- 1 = admin, 2 = buyer, 3 = buyer whose account is deleted, 4 = someone else
UPDATE public.profiles SET is_admin = true WHERE id = 'a0000000-0000-4000-8000-000000000001';

-- sign_up(...): an event of its own with one sign-up, and with p_payment its row in payments (same Stripe session).
CREATE FUNCTION pg_temp.sign_up(p_price text, p_status text, p_amount int DEFAULT 0, p_payment text DEFAULT NULL,
  p_session boolean DEFAULT true, p_consent boolean DEFAULT false, p_user int DEFAULT 2, p_age interval DEFAULT '0')
RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE
  v uuid; v_event uuid;
  v_user uuid := ('a0000000-0000-4000-8000-00000000000' || p_user)::uuid;
  v_session text := CASE WHEN p_session THEN 'cs_673_' || gen_random_uuid() END;
BEGIN
  PERFORM set_config('request.jwt.claims', '', true);
  INSERT INTO public.events (title, event_type, start_time, is_published, price_type, price_cents)
  VALUES ('Test 673', 'single', now() + interval '7 days' - p_age, true, p_price, CASE WHEN p_price = 'paid' THEN 10000 END)
  RETURNING id INTO v_event;
  INSERT INTO public.event_signups (event_id, event_date, user_id, payment_status, amount_paid_cents, stripe_session_id, withdrawal_consent_at, created_at)
  VALUES (v_event, ((now() + interval '7 days' - p_age) AT TIME ZONE 'Europe/Stockholm')::date, v_user, p_status, p_amount, v_session,
          CASE WHEN p_consent THEN now() - p_age END, now() - p_age)
  RETURNING id INTO v;
  IF p_payment IS NOT NULL THEN
    INSERT INTO public.payments (user_id, amount_cents, currency, purchase_type, status, stripe_session_id, created_at, completed_at)
    VALUES (v_user, 10000, 'SEK', 'event', p_payment, v_session, now() - p_age, CASE WHEN p_payment IN ('completed', 'refunded') THEN now() - p_age END);
  END IF;
  RETURN v;
END $$;

-- try_as(role, person, statement with %L for the sign-up, sign-up): 'done', 'nothing' (no row, e.g. RLS), or the
-- error's hint or code. Nothing is left changed.
CREATE FUNCTION pg_temp.try_as(p_role text, p_n int, p_sql text, p_id uuid) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v_n int; v_state text; v_hint text;
BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object(
    'sub', 'a0000000-0000-4000-8000-00000000000' || p_n, 'role', p_role)::text, true);
  BEGIN
    EXECUTE format('SET LOCAL ROLE %I', p_role);
    EXECUTE format(p_sql, p_id);
    GET DIAGNOSTICS v_n = ROW_COUNT;
    RAISE EXCEPTION USING ERRCODE = 'P0999', HINT = CASE WHEN v_n = 1 THEN 'done' ELSE 'nothing' END;
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT;
  END;
  RESET ROLE;
  RETURN COALESCE(NULLIF(v_hint, ''), v_state);
END $$;
CREATE FUNCTION pg_temp.expect(p_what text, p_role text, p_n int, p_sql text, p_id uuid, p_outcome text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE v text := pg_temp.try_as(p_role, p_n, p_sql, p_id);
BEGIN
  IF v IS DISTINCT FROM p_outcome THEN
    RAISE EXCEPTION 'FAIL: % (% %): %, expected %', p_what, p_role, p_n, v, p_outcome;
  END IF;
  RAISE NOTICE 'OK % (% %): %', p_what, p_role, p_n, p_outcome;
END $$;
-- Removal by admin, by service_role and by the buyer (p_buyer: the event may be a paid one, where RLS hides the row).
CREATE FUNCTION pg_temp.expect_removal(p_what text, p_id uuid, p_outcome text, p_buyer text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE d text := 'DELETE FROM public.event_signups WHERE id = %L';
BEGIN
  PERFORM pg_temp.expect(p_what, 'authenticated', 1, d, p_id, p_outcome);
  PERFORM pg_temp.expect(p_what, 'service_role', 1, d, p_id, p_outcome);
  PERFORM pg_temp.expect(p_what, 'authenticated', 2, d, p_id, p_buyer);
END $$;

-- ── 1. Removing a sign-up that belongs to a purchase ─────────────────────────
DO $$
DECLARE s uuid;
BEGIN
  s := pg_temp.sign_up('paid', 'paid', 10000, 'completed');
  PERFORM pg_temp.expect_removal('paid', s, 'signup_purchased', 'nothing');
  -- The event is made free, or free with a donation, after the sale: the buyer's policy now lets the row through.
  UPDATE public.events SET price_type = 'free', price_cents = NULL WHERE id = (SELECT event_id FROM public.event_signups WHERE id = s);
  PERFORM pg_temp.expect_removal('paid, the event is now free', s, 'signup_purchased', 'signup_purchased');
  UPDATE public.events SET price_type = 'donation' WHERE id = (SELECT event_id FROM public.event_signups WHERE id = s);
  PERFORM pg_temp.expect_removal('paid, the event now takes donations', s, 'signup_purchased', 'signup_purchased');
  PERFORM pg_temp.expect('paid, someone else', 'authenticated', 4, 'DELETE FROM public.event_signups WHERE id = %L', s, 'nothing');

  PERFORM pg_temp.expect_removal('refunded', pg_temp.sign_up('free', 'refunded', 10000, 'refunded'), 'signup_purchased', 'signup_purchased');
  PERFORM pg_temp.expect_removal('paid without a payments row', pg_temp.sign_up('free', 'paid', 10000), 'signup_purchased', 'signup_purchased');
  PERFORM pg_temp.expect_removal('only the consent is left', pg_temp.sign_up('free', 'paid', 0, NULL, false, true), 'signup_purchased', 'signup_purchased');
  PERFORM pg_temp.expect_removal('a donation with an amount', pg_temp.sign_up('donation', 'paid', 5000, NULL, false), 'signup_purchased', 'signup_purchased');
  PERFORM pg_temp.expect_removal('paid but not confirmed', pg_temp.sign_up('free', 'pending', 0, 'completed'), 'signup_purchased', 'signup_purchased');
END $$;

-- Several at once: the paid one stops them all.
DO $$
DECLARE a uuid := pg_temp.sign_up('free', 'paid', 0, NULL, false); b uuid := pg_temp.sign_up('paid', 'paid', 10000, 'completed'); v_hint text;
BEGIN
  PERFORM set_config('request.jwt.claims', '{"sub":"a0000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
  BEGIN
    SET LOCAL ROLE authenticated;
    DELETE FROM public.event_signups WHERE id IN (a, b);
    RAISE EXCEPTION 'FAIL: removed together' USING ERRCODE = 'P0998';
  EXCEPTION WHEN SQLSTATE 'P0001' THEN GET STACKED DIAGNOSTICS v_hint = PG_EXCEPTION_HINT;
  END;
  RESET ROLE;
  IF v_hint IS DISTINCT FROM 'signup_purchased' OR (SELECT count(*) FROM public.event_signups WHERE id IN (a, b)) <> 2 THEN
    RAISE EXCEPTION 'FAIL: several at once: %', v_hint;
  END IF;
  RAISE NOTICE 'OK a refused removal of several removes none';
END $$;

-- ── 2. The others can be removed as before ───────────────────────────────────
DO $$
DECLARE s text;
BEGIN
  PERFORM pg_temp.expect_removal('free', pg_temp.sign_up('free', 'paid', 0, NULL, false), 'done', 'done');
  PERFORM pg_temp.expect_removal('donation', pg_temp.sign_up('donation', 'paid', 0, NULL, false), 'done', 'done');
  FOREACH s IN ARRAY ARRAY['pending', 'failed', 'expired'] LOOP
    PERFORM pg_temp.expect_removal('old checkout ' || s, pg_temp.sign_up('free', 'pending', 0, s, true, false, 2, '17 days'), 'done', 'done');
  END LOOP;
  PERFORM pg_temp.expect_removal('old checkout without a payments row', pg_temp.sign_up('free', 'pending', 0, NULL, true, false, 2, '17 days'), 'done', 'done');
END $$;

-- ── 2b. A payment that is under way: only service_role (the webhook) removes it ──
DO $$
DECLARE s uuid; i int; d text := 'DELETE FROM public.event_signups WHERE id = %L';
BEGIN
  FOR i IN 1..3 LOOP
    s := CASE i WHEN 1 THEN pg_temp.sign_up('free', 'pending', 0, 'pending', true, false, 2, '15 days')
                WHEN 2 THEN pg_temp.sign_up('free', 'pending')
                ELSE pg_temp.sign_up('free', 'pending', 0, 'pending', true, false, 2, '2 months') END;
    -- 3: an old sign-up where the same person has started a new payment.
    IF i = 3 THEN UPDATE public.payments SET created_at = now() - interval '1 hour' WHERE stripe_session_id = (SELECT stripe_session_id FROM public.event_signups WHERE id = s); END IF;
    PERFORM pg_temp.expect('open payment ' || i, 'authenticated', 1, d, s, 'signup_open_payment');
    PERFORM pg_temp.expect('open payment ' || i, 'authenticated', 2, d, s, 'signup_open_payment');
    PERFORM pg_temp.expect('open payment ' || i, 'service_role', 1, d, s, 'done');
    PERFORM pg_temp.expect('open payment, moved ' || i, 'authenticated', 1, 'UPDATE public.event_signups SET event_date = event_date + 1 WHERE id = %L', s, 'signup_open_payment');
  END LOOP;
END $$;

-- ── 3. Changing a purchased sign-up ──────────────────────────────────────────
DO $$
DECLARE
  paid uuid := pg_temp.sign_up('paid', 'paid', 10000, 'completed', true, true);
  refunded uuid := pg_temp.sign_up('paid', 'refunded', 10000, 'refunded', true, true);
  free uuid := pg_temp.sign_up('free', 'paid', 0, NULL, false);
  r text; c text;
BEGIN
  FOREACH r IN ARRAY ARRAY['authenticated', 'service_role'] LOOP
    FOREACH c IN ARRAY ARRAY[
      'event_id = (SELECT event_id FROM public.event_signups WHERE id = ''' || free || ''')',
      'event_date = event_date + 1',
      'user_id = ''a0000000-0000-4000-8000-000000000004''',
      'id = gen_random_uuid()',
      'stripe_session_id = NULL',
      'stripe_session_id = ''cs_other''',
      'amount_paid_cents = 0',
      'payment_status = ''pending''',
      'payment_status = ''refunded'', amount_paid_cents = 0',
      -- What an upsert from a second checkout writes.
      'payment_status = ''pending'', stripe_session_id = ''cs_other'', amount_paid_cents = 0'
    ] LOOP
      PERFORM pg_temp.expect('paid: ' || c, r, 1, 'UPDATE public.event_signups SET ' || c || ' WHERE id = %L', paid, 'signup_purchased');
    END LOOP;
    PERFORM pg_temp.expect('paid: refund', r, 1, 'UPDATE public.event_signups SET payment_status = ''refunded'' WHERE id = %L', paid, 'done');
    PERFORM pg_temp.expect('refunded: marked as paid', r, 1, 'UPDATE public.event_signups SET payment_status = ''paid'' WHERE id = %L', refunded, 'signup_purchased');
    PERFORM pg_temp.expect('refunded: moved', r, 1, 'UPDATE public.event_signups SET event_date = event_date + 1, payment_status = ''pending'', stripe_session_id = ''cs_other'' WHERE id = %L', refunded, 'signup_purchased');
    PERFORM pg_temp.expect('free: moved', r, 1, 'UPDATE public.event_signups SET event_date = event_date + 1 WHERE id = %L', free, 'done');
  END LOOP;
  PERFORM pg_temp.expect('paid: confirmation sent', 'service_role', 1, 'UPDATE public.event_signups SET confirmation_sent_at = NULL WHERE id = %L', paid, 'done');
  -- The buyer has no right to change anything.
  PERFORM pg_temp.expect('paid: by the buyer', 'authenticated', 2, 'UPDATE public.event_signups SET event_date = event_date + 1 WHERE id = %L', paid, 'nothing');
  -- A refunded row becomes a new purchase through the checkout only.
  PERFORM pg_temp.expect('refunded: new checkout by admin', 'authenticated', 1,
    'UPDATE public.event_signups SET payment_status = ''pending'', stripe_session_id = ''cs_other'', amount_paid_cents = 0 WHERE id = %L', refunded, 'signup_purchased');
END $$;

-- ── 4. The purchase itself, as service_role runs it ──────────────────────────
DO $$
DECLARE
  s uuid := pg_temp.sign_up('paid', 'pending', 0, 'pending'); r public.event_signups; v_hint text;
BEGIN
  PERFORM set_config('request.jwt.claims', '{"role":"service_role"}', true);
  SET LOCAL ROLE service_role;
  SELECT * INTO r FROM public.event_signups WHERE id = s;

  -- A second try before paying, then the payment (stripe-webhook updates payments first or last).
  INSERT INTO public.event_signups (event_id, event_date, user_id, payment_status, stripe_session_id, amount_paid_cents)
  VALUES (r.event_id, r.event_date, r.user_id, 'pending', 'cs_673_second', 0)
  ON CONFLICT (event_id, event_date, user_id) DO UPDATE SET payment_status = 'pending', stripe_session_id = 'cs_673_second', amount_paid_cents = 0;
  INSERT INTO public.payments (user_id, amount_cents, currency, purchase_type, status, stripe_session_id)
  VALUES (r.user_id, 10000, 'SEK', 'event', 'completed', 'cs_673_second');

  -- Paid but not confirmed yet: another checkout must not take its place.
  BEGIN
    INSERT INTO public.event_signups (event_id, event_date, user_id, payment_status, stripe_session_id, amount_paid_cents)
    VALUES (r.event_id, r.event_date, r.user_id, 'pending', 'cs_673_third', 0)
    ON CONFLICT (event_id, event_date, user_id) DO UPDATE SET payment_status = 'pending', stripe_session_id = 'cs_673_third', amount_paid_cents = 0;
    RAISE EXCEPTION 'FAIL: a paid session was replaced' USING ERRCODE = 'P0998';
  EXCEPTION WHEN SQLSTATE 'P0001' THEN GET STACKED DIAGNOSTICS v_hint = PG_EXCEPTION_HINT;
  END;
  IF v_hint IS DISTINCT FROM 'signup_purchased' THEN RAISE EXCEPTION 'FAIL: hint %', v_hint; END IF;
  UPDATE public.event_signups SET payment_status = 'paid', amount_paid_cents = 10000, withdrawal_consent_at = now() WHERE id = s AND payment_status = 'pending';
  IF NOT FOUND THEN RAISE EXCEPTION 'FAIL: payment not confirmed'; END IF;
  RAISE NOTICE 'OK a purchase is confirmed, also after a second try';

  -- Refund, new checkout for the same date, abandoned, tried again and paid.
  UPDATE public.payments SET status = 'refunded' WHERE stripe_session_id = 'cs_673_second';
  UPDATE public.event_signups SET payment_status = 'refunded' WHERE id = s;
  UPDATE public.event_signups SET payment_status = 'pending', stripe_session_id = 'cs_673_4', amount_paid_cents = 0 WHERE id = s;
  INSERT INTO public.payments (user_id, amount_cents, currency, purchase_type, status, stripe_session_id)
  VALUES (r.user_id, 10000, 'SEK', 'event', 'expired', 'cs_673_4');
  UPDATE public.event_signups SET payment_status = 'pending', stripe_session_id = 'cs_673_5', amount_paid_cents = 0 WHERE id = s;
  UPDATE public.event_signups SET payment_status = 'paid', amount_paid_cents = 10000 WHERE id = s;
  RESET ROLE;
  IF (SELECT payment_status || stripe_session_id FROM public.event_signups WHERE id = s) <> 'paidcs_673_5' THEN RAISE EXCEPTION 'FAIL: bought again'; END IF;
  RAISE NOTICE 'OK a refunded buyer can buy the same date again';

  -- An abandoned checkout is cleaned up (failPendingSession in stripe-webhook).
  s := pg_temp.sign_up('paid', 'pending', 0, 'pending');
  PERFORM set_config('request.jwt.claims', '{"role":"service_role"}', true);
  SET LOCAL ROLE service_role;
  DELETE FROM public.event_signups WHERE id = s AND payment_status = 'pending';
  RESET ROLE;
  IF EXISTS (SELECT 1 FROM public.event_signups WHERE id = s) THEN RAISE EXCEPTION 'FAIL: abandoned checkout left'; END IF;
  RAISE NOTICE 'OK an abandoned checkout is cleaned up';
END $$;

-- ── 4b. A refunded purchase survives a new checkout for the same date ────────
-- checkout(...) and abandon(...) write what create-event-checkout-session and failPendingSession write.
CREATE FUNCTION pg_temp.checkout(p_id uuid, p_session text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE r public.event_signups;
BEGIN
  SELECT * INTO r FROM public.event_signups WHERE id = p_id;
  PERFORM set_config('request.jwt.claims', '{"role":"service_role"}', true);
  SET LOCAL ROLE service_role;
  INSERT INTO public.payments (user_id, amount_cents, currency, purchase_type, status, stripe_session_id)
  VALUES (r.user_id, 10000, 'SEK', 'event', 'pending', p_session);
  INSERT INTO public.event_signups (event_id, event_date, user_id, payment_status, stripe_session_id, amount_paid_cents)
  VALUES (r.event_id, r.event_date, r.user_id, 'pending', p_session, 0)
  ON CONFLICT (event_id, event_date, user_id) DO UPDATE
    SET payment_status = EXCLUDED.payment_status, stripe_session_id = EXCLUDED.stripe_session_id, amount_paid_cents = EXCLUDED.amount_paid_cents;
  RESET ROLE;
END $$;
CREATE FUNCTION pg_temp.abandon(p_session text) RETURNS int LANGUAGE plpgsql AS $$
DECLARE n int;
BEGIN
  PERFORM set_config('request.jwt.claims', '{"role":"service_role"}', true);
  SET LOCAL ROLE service_role;
  DELETE FROM public.event_signups WHERE stripe_session_id = p_session AND payment_status = 'pending';
  GET DIAGNOSTICS n = ROW_COUNT;
  UPDATE public.payments SET status = 'expired' WHERE stripe_session_id = p_session AND status = 'pending';
  RESET ROLE;
  RETURN n;
END $$;
DO $$
DECLARE
  s uuid; e uuid; v_consent boolean; b public.event_signups; a public.event_signups; x text; n int;
  v_del text := 'DELETE FROM public.event_signups WHERE id = %L';
BEGIN
  FOREACH v_consent IN ARRAY ARRAY[true, false] LOOP
    x := 'cs_673_again_' || v_consent || '_';
    s := pg_temp.sign_up('paid', 'refunded', 10000, 'refunded', true, v_consent);
    UPDATE public.event_signups SET withdrawal_consent_version = CASE WHEN v_consent THEN 'v1' END WHERE id = s;
    SELECT * INTO b FROM public.event_signups WHERE id = s;

    -- Abandoned, also after a second try: everything is as before.
    PERFORM pg_temp.checkout(s, x || 1);
    PERFORM pg_temp.checkout(s, x || 2);
    SELECT * INTO a FROM public.event_signups WHERE id = s;
    IF a.payment_status <> 'pending' OR a.withdrawal_consent_at IS NOT NULL OR jsonb_array_length(a.earlier_purchases) <> 1 THEN RAISE EXCEPTION 'FAIL: new checkout: %', a; END IF;
    PERFORM pg_temp.expect('new checkout after a refund', 'authenticated', 1, v_del, s, 'signup_purchased');
    IF pg_temp.abandon(x || 1) <> 0 OR pg_temp.abandon(x || 2) <> 0 THEN RAISE EXCEPTION 'FAIL: rows deleted'; END IF;
    SELECT * INTO a FROM public.event_signups WHERE id = s;
    IF a IS DISTINCT FROM b THEN RAISE EXCEPTION 'FAIL: not restored: % -> %', b, a; END IF;
    RAISE NOTICE 'OK the refunded purchase is back after an abandoned checkout (consent %)', v_consent;

    -- Bought again, refunded again, abandoned: both refunded purchases are still there.
    PERFORM pg_temp.checkout(s, x || 3);
    SET LOCAL ROLE service_role;
    UPDATE public.event_signups SET payment_status = 'paid', amount_paid_cents = 12000, withdrawal_consent_at = now() WHERE stripe_session_id = x || 3 AND payment_status = 'pending';
    UPDATE public.payments SET status = 'completed' WHERE stripe_session_id = x || 3;
    RESET ROLE;
    PERFORM pg_temp.expect('bought again', 'service_role', 1, v_del, s, 'signup_purchased');
    IF (SELECT earlier_purchases->0->>'stripe_session_id' FROM public.event_signups WHERE id = s) IS DISTINCT FROM b.stripe_session_id THEN RAISE EXCEPTION 'FAIL: bought again'; END IF;
    PERFORM set_config('request.jwt.claims', '{"role":"service_role"}', true);
    SET LOCAL ROLE service_role;
    UPDATE public.payments SET status = 'refunded' WHERE stripe_session_id = x || 3;
    UPDATE public.event_signups SET payment_status = 'refunded' WHERE stripe_session_id = x || 3 AND payment_status IN ('paid', 'pending');
    RESET ROLE;
    PERFORM pg_temp.checkout(s, x || 4);
    PERFORM pg_temp.abandon(x || 4);
    SELECT * INTO a FROM public.event_signups WHERE id = s;
    IF a.payment_status <> 'refunded' OR a.stripe_session_id <> x || 3 OR a.amount_paid_cents <> 12000
       OR jsonb_array_length(a.earlier_purchases) <> 1 OR a.earlier_purchases->0->>'stripe_session_id' <> b.stripe_session_id THEN RAISE EXCEPTION 'FAIL: refunded again: %', a; END IF;
    RAISE NOTICE 'OK two refunded purchases are both kept (consent %)', v_consent;
  END LOOP;

  -- Paid, but the sign-up is not confirmed yet: the cleanup must not turn it back.
  s := pg_temp.sign_up('paid', 'refunded', 10000, 'refunded');
  PERFORM pg_temp.checkout(s, 'cs_673_late');
  UPDATE public.payments SET status = 'completed' WHERE stripe_session_id = 'cs_673_late';
  PERFORM pg_temp.expect('paid again but not confirmed', 'service_role', 1, v_del, s, 'signup_purchased');

  -- A new checkout that is never cleaned up is still a purchase for the event and the purge.
  s := pg_temp.sign_up('paid', 'refunded', 0, 'refunded', true, false, 2, '2 years');
  UPDATE public.event_signups SET payment_status = 'pending', stripe_session_id = 'cs_673_stuck', earlier_purchases = '[{"stripe_session_id":"cs_old","amount_paid_cents":0}]' WHERE id = s
    RETURNING event_id INTO e;
  IF NOT (SELECT is_purchase FROM public._expired_event_signups() WHERE id = s) THEN RAISE EXCEPTION 'FAIL: the purge does not see the earlier purchase'; END IF;
  PERFORM pg_temp.expect('event with an earlier purchase', 'authenticated', 1, 'DELETE FROM public.events WHERE id = %L', e, 'has_purchases');
  RAISE NOTICE 'OK the event and the purge count an earlier purchase';

  -- Account deletion takes it all, also during a new checkout.
  s := pg_temp.sign_up('paid', 'refunded', 10000, 'refunded', true, true, 4);
  PERFORM pg_temp.checkout(s, 'cs_673_account');
  DELETE FROM auth.users WHERE id = 'a0000000-0000-4000-8000-000000000004';
  IF EXISTS (SELECT 1 FROM public.event_signups WHERE id = s) THEN RAISE EXCEPTION 'FAIL: account deletion'; END IF;
  RAISE NOTICE 'OK an account is deleted during a new checkout';
END $$;

-- The column cannot be written by a client, not even by service_role.
DO $$
DECLARE s uuid := pg_temp.sign_up('free', 'paid', 0, NULL, false); e uuid; r text; n int;
BEGIN
  SELECT event_id INTO e FROM public.event_signups WHERE id = s;
  DELETE FROM public.event_signups WHERE id = s;
  FOREACH r IN ARRAY ARRAY['authenticated', 'service_role'] LOOP
    PERFORM set_config('request.jwt.claims', json_build_object('sub', 'a0000000-0000-4000-8000-000000000002', 'role', r)::text, true);
    EXECUTE format('SET LOCAL ROLE %I', r);
    INSERT INTO public.event_signups (event_id, event_date, user_id, earlier_purchases)
    VALUES (e, ((now() + interval '7 days') AT TIME ZONE 'Europe/Stockholm')::date, 'a0000000-0000-4000-8000-000000000002', '[{}]') RETURNING id INTO s;
    RESET ROLE;
    IF r = 'authenticated' THEN PERFORM set_config('request.jwt.claims', '{"sub":"a0000000-0000-4000-8000-000000000001","role":"authenticated"}', true); END IF;
    EXECUTE format('SET LOCAL ROLE %I', r);
    UPDATE public.event_signups SET earlier_purchases = '[{}]' WHERE id = s;
    GET DIAGNOSTICS n = ROW_COUNT;
    RESET ROLE;
    IF n <> 1 OR (SELECT earlier_purchases FROM public.event_signups WHERE id = s) IS NOT NULL THEN RAISE EXCEPTION 'FAIL: % wrote earlier_purchases', r; END IF;
    DELETE FROM public.event_signups WHERE id = s;
  END LOOP;
  RAISE NOTICE 'OK no client can write earlier_purchases';
  -- Others see nothing of the row.
  s := pg_temp.sign_up('paid', 'refunded', 10000, 'refunded');
  PERFORM pg_temp.checkout(s, 'cs_673_read');
  PERFORM set_config('request.jwt.claims', '{"sub":"a0000000-0000-4000-8000-000000000003","role":"authenticated"}', true);
  SET LOCAL ROLE authenticated;
  SELECT count(*) INTO n FROM public.event_signups WHERE earlier_purchases IS NOT NULL;
  RESET ROLE;
  IF n <> 0 THEN RAISE EXCEPTION 'FAIL: someone else reads earlier purchases'; END IF;
  RAISE NOTICE 'OK only the buyer and admin can read it';
END $$;

-- ── 5. Account deletion, the event and the purge ─────────────────────────────
DO $$
DECLARE s uuid; e uuid; old_free uuid; old_paid uuid;
BEGIN
  -- As the edge function delete-account: pseudonymize_account() as service_role, then the account itself. Supabase
  -- Auth does that as supabase_auth_admin, which this test may not become; the cascade runs as postgres either way.
  s := pg_temp.sign_up('paid', 'paid', 10000, 'completed', true, true, 3);
  PERFORM set_config('request.jwt.claims', '{"role":"service_role"}', true);
  SET LOCAL ROLE service_role;
  PERFORM public.pseudonymize_account('a0000000-0000-4000-8000-000000000003');
  RESET ROLE;
  DELETE FROM auth.users WHERE id = 'a0000000-0000-4000-8000-000000000003';
  IF EXISTS (SELECT 1 FROM public.event_signups WHERE id = s) OR EXISTS (SELECT 1 FROM auth.users WHERE id = 'a0000000-0000-4000-8000-000000000003') THEN
    RAISE EXCEPTION 'FAIL: account deletion';
  END IF;
  RAISE NOTICE 'OK an account is deleted together with its paid sign-ups, as before';

  -- An admin deletes an event with only free sign-ups.
  s := pg_temp.sign_up('free', 'paid', 0, NULL, false);
  SELECT event_id INTO e FROM public.event_signups WHERE id = s;
  PERFORM pg_temp.expect('event with a free sign-up', 'authenticated', 1, 'DELETE FROM public.events WHERE id = %L', e, 'done');
  s := pg_temp.sign_up('paid', 'paid', 10000, 'completed');
  SELECT event_id INTO e FROM public.event_signups WHERE id = s;
  PERFORM pg_temp.expect('event with a paid sign-up', 'authenticated', 1, 'DELETE FROM public.events WHERE id = %L', e, 'has_purchases');

  -- The purge, also when service_role starts it.
  old_free := pg_temp.sign_up('free', 'paid', 0, NULL, false, false, 2, '9 years');
  old_paid := pg_temp.sign_up('paid', 'paid', 10000, 'completed', true, true, 2, '9 years');
  DELETE FROM public.admin_settings WHERE key = 'purchase_retention';
  SET LOCAL ROLE service_role;
  PERFORM public.purge_expired_data();
  RESET ROLE;
  IF EXISTS (SELECT 1 FROM public.event_signups WHERE id = old_free) OR NOT EXISTS (SELECT 1 FROM public.event_signups WHERE id = old_paid) THEN
    RAISE EXCEPTION 'FAIL: the purge of sign-ups';
  END IF;
  INSERT INTO public.admin_settings (key, value) VALUES ('purchase_retention', '{"v":1,"enabled":true,"years":7}');
  SET LOCAL ROLE service_role;
  PERFORM public.purge_expired_data();
  RESET ROLE;
  IF EXISTS (SELECT 1 FROM public.event_signups WHERE id = old_paid) THEN RAISE EXCEPTION 'FAIL: the purge of purchase records'; END IF;
  RAISE NOTICE 'OK the purge deletes free sign-ups, and paid ones when their time is up';
END $$;

-- ── 6. Access ────────────────────────────────────────────────────────────────
DO $$
DECLARE v text;
BEGIN
  FOREACH v IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF has_function_privilege(v, 'public.keep_purchased_signup()', 'EXECUTE') THEN RAISE EXCEPTION 'FAIL: % may run the function', v; END IF;
  END LOOP;
  RAISE NOTICE 'OK the trigger function is closed';
  -- The trigger lets the table's owner through, since cascades run as the owner.
  IF (SELECT tableowner FROM pg_tables WHERE schemaname = 'public' AND tablename = 'event_signups') <> 'postgres' THEN
    RAISE EXCEPTION 'FAIL: event_signups is not owned by postgres';
  END IF;
  RAISE NOTICE 'OK the table is owned by postgres';
END $$;

ROLLBACK;
