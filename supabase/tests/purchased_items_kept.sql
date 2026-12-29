-- SQL test for the migrations 20261226100000 and 20261227110000: a course, service or event that has
-- purchases cannot be deleted.
-- Runs locally with `npm run test:db` (supabase/README.md), never against production.
-- Everything happens in a transaction that is rolled back. Each check prints "OK ..." or raises.

BEGIN;

INSERT INTO auth.users (id, email, instance_id, aud, role)
SELECT ('a0000000-0000-4000-8000-00000000000' || n)::uuid, 'person' || n || '@test.invalid',
       '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated'
FROM generate_series(1, 4) n;
INSERT INTO public.profiles (id, email)
SELECT id, email FROM auth.users WHERE email LIKE 'person%@test.invalid' ON CONFLICT (id) DO NOTHING;
-- 1 = admin, 2 = buyer, 3 = buyer whose account is deleted, 4 = the course's instructor
UPDATE public.profiles SET is_admin = true      WHERE id = 'a0000000-0000-4000-8000-000000000001';
UPDATE public.profiles SET is_instructor = true WHERE id = 'a0000000-0000-4000-8000-000000000004';

CREATE TEMP TABLE t_item (name text PRIMARY KEY, kind text, id uuid) ON COMMIT DROP;

CREATE FUNCTION pg_temp.course(p_name text) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE v uuid;
BEGIN
  INSERT INTO public.courses (title, slug, is_published, is_free)
  VALUES (p_name, 'test-618-' || replace(p_name, ' ', '-'), true, false) RETURNING id INTO v;
  INSERT INTO public.cohorts (course_id, name, start_date, is_default) VALUES (v, 'C', current_date, true);
  INSERT INTO public.modules (course_id, title) VALUES (v, 'M');
  INSERT INTO t_item VALUES (p_name, 'courses', v);
  RETURN v;
END $$;
CREATE FUNCTION pg_temp.service(p_name text) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE v uuid;
BEGIN
  INSERT INTO public.services (title, slug) VALUES (p_name, 'test-618-' || replace(p_name, ' ', '-')) RETURNING id INTO v;
  INSERT INTO t_item VALUES (p_name, 'services', v);
  RETURN v;
END $$;
CREATE FUNCTION pg_temp.event(p_name text, p_price text DEFAULT 'paid', p_type text DEFAULT 'single') RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE v uuid;
BEGIN
  INSERT INTO public.events (title, event_type, recurrence_rule, start_time, is_published, price_type, price_cents)
  VALUES (p_name, p_type, CASE WHEN p_type = 'recurring' THEN 'weekly' END, now() + interval '7 days', true, p_price,
          CASE WHEN p_price = 'paid' THEN 10000 END)
  RETURNING id INTO v;
  INSERT INTO t_item VALUES (p_name, 'events', v);
  RETURN v;
END $$;
-- A sign-up and, with p_payment, its row in payments. They share the Stripe session, as in create-event-checkout-session.
CREATE FUNCTION pg_temp.sign_up(p_event uuid, p_status text, p_amount int DEFAULT 0, p_payment text DEFAULT NULL,
  p_age interval DEFAULT '0', p_payment_age interval DEFAULT '0', p_user int DEFAULT 2, p_session boolean DEFAULT true, p_day date DEFAULT current_date + 7)
RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE v uuid; v_user uuid := ('a0000000-0000-4000-8000-00000000000' || p_user)::uuid;
        v_session text := CASE WHEN p_session THEN 'cs_645_' || gen_random_uuid() END;
BEGIN
  INSERT INTO public.event_signups (event_id, event_date, user_id, payment_status, amount_paid_cents, stripe_session_id, created_at)
  VALUES (p_event, p_day, v_user, p_status, p_amount, v_session, now() - p_age) RETURNING id INTO v;
  IF p_payment IS NOT NULL THEN
    INSERT INTO public.payments (user_id, amount_cents, currency, purchase_type, status, stripe_session_id, created_at)
    VALUES (v_user, 10000, 'SEK', 'event', p_payment, v_session, now() - p_payment_age);
  END IF;
  RETURN v;
END $$;
CREATE FUNCTION pg_temp.enrol(p_course uuid, p_status text, p_before text DEFAULT NULL, p_reserved timestamptz DEFAULT NULL, p_user int DEFAULT 2)
RETURNS uuid LANGUAGE sql AS $$
  INSERT INTO public.enrollments (user_id, course_id, cohort_id, payment_status, status_before_removal, removed_at, seat_reserved_until)
  SELECT ('a0000000-0000-4000-8000-00000000000' || p_user)::uuid, p_course, ch.id, p_status, p_before,
         CASE WHEN p_status = 'removed' THEN now() END, p_reserved
  FROM public.cohorts ch WHERE ch.course_id = p_course RETURNING id $$;
CREATE FUNCTION pg_temp.pay(p_course uuid, p_service uuid, p_status text, p_age interval DEFAULT '0', p_user int DEFAULT 2, p_amount int DEFAULT 10000)
RETURNS void LANGUAGE sql AS $$
  INSERT INTO public.payments (user_id, course_id, service_id, amount_cents, currency, purchase_type, status, created_at)
  VALUES (('a0000000-0000-4000-8000-00000000000' || p_user)::uuid, p_course, p_service, p_amount, 'EUR',
          CASE WHEN p_service IS NULL THEN 'course' ELSE 'service' END, p_status, now() - p_age) $$;
CREATE FUNCTION pg_temp.buy(p_service uuid, p_status text, p_age interval DEFAULT '0', p_user int DEFAULT 2)
RETURNS void LANGUAGE sql AS $$
  INSERT INTO public.service_purchases (user_id, service_id, payment_status, created_at)
  VALUES (('a0000000-0000-4000-8000-00000000000' || p_user)::uuid, p_service, p_status, now() - p_age) $$;
CREATE FUNCTION pg_temp.course_invoice(p_course uuid, p_user int DEFAULT 2) RETURNS uuid LANGUAGE sql AS $$
  SELECT public.create_course_invoice_order(('a0000000-0000-4000-8000-00000000000' || p_user)::uuid, p_course,
    (SELECT id FROM public.cohorts WHERE course_id = p_course), 'course', 'EUR', 'Company', '556000-0001', 'Street 1',
    'person@test.invalid', 'Ref', 'SE', 80000, 25, 20000, 'Moms', NULL, 0) $$;
CREATE FUNCTION pg_temp.service_invoice(p_service uuid, p_status text) RETURNS void LANGUAGE sql AS $$
  INSERT INTO public.service_purchases (user_id, service_id, payment_status, invoice_company_name, invoice_org_nr, invoice_address,
    invoice_email, net_amount_cents, tax_rate, tax_amount_cents, tax_name, cancelled_at)
  VALUES ('a0000000-0000-4000-8000-000000000002', p_service, p_status, 'Company', '556000-0001', 'Street 1',
    'person@test.invalid', 80000, 25, 20000, 'Moms', CASE WHEN p_status = 'cancelled' THEN now() END) $$;

-- remove_as(role, person, item): deletes it as that role and says what happened:
-- 'deleted', 'nothing' (no row, e.g. RLS), or the error's hint or code. Nothing is left deleted.
CREATE FUNCTION pg_temp.remove_as(p_role text, p_n int, p_name text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE i record; v_n int; v_state text; v_hint text;
BEGIN
  SELECT * INTO STRICT i FROM t_item WHERE name = p_name;
  PERFORM set_config('request.jwt.claims', json_build_object(
    'sub', 'a0000000-0000-4000-8000-00000000000' || p_n, 'role', p_role)::text, true);
  BEGIN
    EXECUTE format('SET LOCAL ROLE %I', p_role);
    EXECUTE format('DELETE FROM public.%I WHERE id = %L', i.kind, i.id);
    GET DIAGNOSTICS v_n = ROW_COUNT;
    RAISE EXCEPTION USING ERRCODE = 'P0999', HINT = CASE WHEN v_n = 1 THEN 'deleted' ELSE 'nothing' END;
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT;
  END;
  RESET ROLE;
  RETURN COALESCE(NULLIF(v_hint, ''), v_state);
END $$;

-- expect(item, outcome): the same for admin and for service_role.
CREATE FUNCTION pg_temp.expect(p_name text, p_outcome text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE a text := pg_temp.remove_as('authenticated', 1, p_name); s text := pg_temp.remove_as('service_role', 1, p_name);
BEGIN
  IF a IS DISTINCT FROM p_outcome OR s IS DISTINCT FROM p_outcome THEN
    RAISE EXCEPTION 'FAIL: % : admin %, service_role %, expected %', p_name, a, s, p_outcome;
  END IF;
  RAISE NOTICE 'OK % : %', p_name, p_outcome;
END $$;

-- ── 1. Courses ───────────────────────────────────────────────────────────────
DO $$
DECLARE c uuid; s text;
BEGIN
  PERFORM pg_temp.course('course without anyone');
  PERFORM pg_temp.expect('course without anyone', 'deleted');

  FOREACH s IN ARRAY ARRAY['completed', 'paid', 'refunded'] LOOP
    PERFORM pg_temp.pay(pg_temp.course('course payment ' || s), NULL, s, '3 years');
    PERFORM pg_temp.expect('course payment ' || s, 'has_purchases');
  END LOOP;
  PERFORM pg_temp.pay(pg_temp.course('course free with coupon'), NULL, 'completed', '0', 2, 0);
  PERFORM pg_temp.expect('course free with coupon', 'has_purchases');

  -- Purchases that have no row in payments.
  FOREACH s IN ARRAY ARRAY['paid', 'refunded', 'invoiced'] LOOP
    PERFORM pg_temp.enrol(pg_temp.course('course enrolment ' || s), s);
    PERFORM pg_temp.expect('course enrolment ' || s, 'has_purchases');
  END LOOP;
  PERFORM pg_temp.enrol(pg_temp.course('course removed after paying'), 'removed', 'paid');
  PERFORM pg_temp.expect('course removed after paying', 'has_purchases');

  -- No money: free places and attempts that came to nothing.
  c := pg_temp.course('course free and failed');
  PERFORM pg_temp.enrol(c, 'free');
  PERFORM pg_temp.enrol(c, 'removed', 'free', NULL, 3);
  PERFORM pg_temp.enrol(c, 'failed', NULL, NULL, 4);
  PERFORM pg_temp.pay(c, NULL, 'failed');
  PERFORM pg_temp.pay(c, NULL, 'expired');
  PERFORM pg_temp.pay(c, NULL, 'pending', '17 days');
  PERFORM pg_temp.expect('course free and failed', 'deleted');

  -- A checkout that is still open.
  PERFORM pg_temp.pay(pg_temp.course('course open payment'), NULL, 'pending', '15 days');
  PERFORM pg_temp.expect('course open payment', 'has_open_payment');
  PERFORM pg_temp.enrol(pg_temp.course('course reserved seat'), 'pending', NULL, now() + interval '10 minutes');
  PERFORM pg_temp.expect('course reserved seat', 'has_open_payment');
  PERFORM pg_temp.enrol(pg_temp.course('course lapsed seat'), 'pending', NULL, now() - interval '1 minute');
  PERFORM pg_temp.expect('course lapsed seat', 'deleted');
END $$;

-- ── 2. Services ──────────────────────────────────────────────────────────────
DO $$
DECLARE v uuid; s text;
BEGIN
  PERFORM pg_temp.service('service without anyone');
  PERFORM pg_temp.expect('service without anyone', 'deleted');

  FOREACH s IN ARRAY ARRAY['paid', 'refunded'] LOOP
    PERFORM pg_temp.buy(pg_temp.service('service purchase ' || s), s);
    PERFORM pg_temp.expect('service purchase ' || s, 'has_purchases');
  END LOOP;
  PERFORM pg_temp.pay(NULL, pg_temp.service('service payment only'), 'completed');
  PERFORM pg_temp.expect('service payment only', 'has_purchases');

  PERFORM pg_temp.buy(pg_temp.service('service open checkout'), 'pending');
  PERFORM pg_temp.expect('service open checkout', 'has_open_payment');
  v := pg_temp.service('service abandoned checkout');
  PERFORM pg_temp.buy(v, 'pending', '17 days');
  PERFORM pg_temp.pay(NULL, v, 'expired');
  PERFORM pg_temp.expect('service abandoned checkout', 'deleted');
END $$;

-- ── 3. Invoices ──────────────────────────────────────────────────────────────
DO $$
DECLARE c uuid; e uuid; s text;
BEGIN
  FOREACH s IN ARRAY ARRAY['invoiced', 'paid', 'cancelled'] LOOP
    PERFORM pg_temp.service_invoice(pg_temp.service('service invoice ' || s), s);
    PERFORM pg_temp.expect('service invoice ' || s, 'has_purchases');
  END LOOP;

  PERFORM pg_temp.course_invoice(pg_temp.course('course invoice'));
  PERFORM pg_temp.expect('course invoice', 'has_purchases');

  PERFORM set_config('request.jwt.claims', '{"sub":"a0000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
  e := pg_temp.course_invoice(pg_temp.course('course cancelled invoice'));
  PERFORM public.cancel_course_invoice(e);
  PERFORM pg_temp.expect('course cancelled invoice', 'has_purchases');

  -- The buyer's account is deleted: only the kept records are left, and the deletion itself still works.
  c := pg_temp.course('course invoice without account');
  PERFORM pg_temp.course_invoice(c, 3);
  PERFORM pg_temp.pay(pg_temp.course('course payment without account'), NULL, 'completed', '0', 3);
  PERFORM pg_temp.buy(pg_temp.service('service purchase without account'), 'paid', '0', 3);
  PERFORM pg_temp.sign_up(pg_temp.event('event paid without account'), 'paid', 10000, 'completed', '0', '0', 3);
  PERFORM pg_temp.expect('event paid without account', 'has_purchases');
  PERFORM public.pseudonymize_account('a0000000-0000-4000-8000-000000000003');
  DELETE FROM auth.users WHERE id = 'a0000000-0000-4000-8000-000000000003';
  IF NOT FOUND OR EXISTS (SELECT 1 FROM public.enrollments WHERE course_id = c) THEN RAISE EXCEPTION 'FAIL: account deletion'; END IF;
  RAISE NOTICE 'OK an account with purchases is deleted as before';
  PERFORM pg_temp.expect('course invoice without account', 'has_purchases');
  PERFORM pg_temp.expect('course payment without account', 'has_purchases');
  PERFORM pg_temp.expect('service purchase without account', 'has_purchases');
  -- The sign-up went with the account (20261214100000), so there is nothing left that the event would keep.
  PERFORM pg_temp.expect('event paid without account', 'deleted');
END $$;

-- ── 3b. Events ────────────────────────────────────────────────────────
DO $$
DECLARE v uuid; s uuid; n int;
BEGIN
  PERFORM pg_temp.event('event without anyone');
  PERFORM pg_temp.expect('event without anyone', 'deleted');

  PERFORM pg_temp.sign_up(pg_temp.event('event paid'), 'paid', 10000, 'completed', '3 years', '3 years');
  PERFORM pg_temp.expect('event paid', 'has_purchases');
  PERFORM pg_temp.sign_up(pg_temp.event('event refunded'), 'refunded', 10000, 'refunded');
  PERFORM pg_temp.expect('event refunded', 'has_purchases');
  -- create-event-checkout-session only logs when the payments row could not be saved.
  PERFORM pg_temp.sign_up(pg_temp.event('event paid without payments row'), 'paid', 10000);
  PERFORM pg_temp.expect('event paid without payments row', 'has_purchases');
  -- The money has arrived but the sign-up is not updated yet, or never was.
  PERFORM pg_temp.sign_up(pg_temp.event('event paid but not confirmed'), 'pending', 0, 'completed', '2 years', '2 years');
  PERFORM pg_temp.expect('event paid but not confirmed', 'has_purchases');
  PERFORM pg_temp.sign_up(pg_temp.event('event donation with amount', 'donation'), 'paid', 5000, NULL, '0', '0', 2, false);
  PERFORM pg_temp.expect('event donation with amount', 'has_purchases');
  -- One paid session of a series, among free sign-ups.
  v := pg_temp.event('event series', 'paid', 'recurring');
  PERFORM pg_temp.sign_up(v, 'paid', 0, NULL, '0', '0', 2, false);
  PERFORM pg_temp.sign_up(v, 'paid', 10000, 'completed', '0', '0', 2, true, current_date + 14);
  PERFORM pg_temp.expect('event series', 'has_purchases');
  -- The price was removed after the sale.
  v := pg_temp.event('event made free');
  PERFORM pg_temp.sign_up(v, 'paid', 10000, 'completed');
  UPDATE public.events SET price_type = 'free', price_cents = NULL WHERE id = v;
  PERFORM pg_temp.expect('event made free', 'has_purchases');

  -- A checkout that is still open.
  PERFORM pg_temp.sign_up(pg_temp.event('event open payment'), 'pending', 0, 'pending', '15 days', '15 days');
  PERFORM pg_temp.expect('event open payment', 'has_open_payment');
  PERFORM pg_temp.sign_up(pg_temp.event('event open without payments row'), 'pending');
  PERFORM pg_temp.expect('event open without payments row', 'has_open_payment');
  PERFORM pg_temp.sign_up(pg_temp.event('event new attempt'), 'pending', 0, 'pending', '2 months', '1 hour');
  PERFORM pg_temp.expect('event new attempt', 'has_open_payment');
  v := pg_temp.event('event abandoned');
  PERFORM pg_temp.sign_up(v, 'pending', 0, 'pending', '17 days', '17 days');
  PERFORM pg_temp.sign_up(v, 'pending', 0, 'expired', '17 days', '17 days', 4);
  PERFORM pg_temp.expect('event abandoned', 'deleted');

  -- Free sign-ups go with the event. Deleted for real here, unlike in expect().
  v := pg_temp.event('event free', 'free');
  PERFORM pg_temp.sign_up(v, 'paid', 0, NULL, '0', '0', 2, false);
  PERFORM pg_temp.sign_up(pg_temp.event('event donation', 'donation'), 'paid', 0, NULL, '0', '0', 2, false);
  PERFORM pg_temp.expect('event free', 'deleted');
  PERFORM pg_temp.expect('event donation', 'deleted');
  DELETE FROM public.events WHERE id = v;
  IF EXISTS (SELECT 1 FROM public.event_signups WHERE event_id = v) THEN RAISE EXCEPTION 'FAIL: free sign-ups left'; END IF;
  RAISE NOTICE 'OK free sign-ups are deleted with the event';

  -- The purge: the event can be deleted when the purge has deleted its sign-ups.
  v := pg_temp.event('event purged');
  UPDATE public.events SET start_time = now() - interval '9 years' WHERE id = v;
  s := pg_temp.sign_up(v, 'paid', 10000, 'completed', '9 years', '9 years', 2, true, (current_date - interval '9 years')::date);
  UPDATE public.payments SET completed_at = created_at WHERE stripe_session_id = (SELECT stripe_session_id FROM public.event_signups WHERE id = s);
  DELETE FROM public.admin_settings WHERE key = 'purchase_retention';
  PERFORM public.purge_expired_data();
  PERFORM pg_temp.expect('event purged', 'has_purchases');
  INSERT INTO public.admin_settings (key, value) VALUES ('purchase_retention', '{"v":1,"enabled":true,"years":7}');
  PERFORM public.purge_expired_data();
  DELETE FROM public.admin_settings WHERE key = 'purchase_retention';
  IF EXISTS (SELECT 1 FROM public.event_signups WHERE id = s) THEN RAISE EXCEPTION 'FAIL: the purge left the sign-up'; END IF;
  PERFORM pg_temp.expect('event purged', 'deleted');
  RAISE NOTICE 'OK an event can be deleted after the purge';

  -- Many at once: the paid one stops them all.
  SELECT count(*) INTO n FROM public.event_signups;
  BEGIN
    DELETE FROM public.events WHERE id IN (SELECT id FROM t_item WHERE kind = 'events');
    RAISE EXCEPTION 'FAIL: events deleted together' USING ERRCODE = 'P0998';
  EXCEPTION WHEN SQLSTATE 'P0001' THEN NULL;
  END;
  IF n <> (SELECT count(*) FROM public.event_signups) THEN RAISE EXCEPTION 'FAIL: sign-ups lost'; END IF;
  RAISE NOTICE 'OK a refused deletion of events removes nothing';
END $$;

-- A participant can sign up for a free event, but not with a row that looks like a purchase and stops its deletion.
DO $$
DECLARE v uuid := pg_temp.event('event self sign-up', 'free'); s text;
BEGIN
  PERFORM set_config('request.jwt.claims', '{"sub":"a0000000-0000-4000-8000-000000000002","role":"authenticated"}', true);
  SET LOCAL ROLE authenticated;
  FOREACH s IN ARRAY ARRAY['pending', 'refunded'] LOOP
    BEGIN
      INSERT INTO public.event_signups (event_id, event_date, user_id, payment_status)
      VALUES (v, current_date + 7, 'a0000000-0000-4000-8000-000000000002', s);
      RAISE EXCEPTION 'FAIL: signed up as %', s;
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
  END LOOP;
  INSERT INTO public.event_signups (event_id, event_date, user_id) VALUES (v, current_date + 7, 'a0000000-0000-4000-8000-000000000002');
  RESET ROLE;
  PERFORM pg_temp.expect('event self sign-up', 'deleted');
  RAISE NOTICE 'OK a participant cannot stop the deletion of a free event';
END $$;

-- ── 4. Nothing is lost by the refused attempts, and one course in many stops them all ──
DO $$
DECLARE v_before bigint; v_after bigint; v_hint text;
BEGIN
  SELECT (SELECT count(*) FROM public.payments) + (SELECT count(*) FROM public.service_purchases)
       + (SELECT count(*) FROM public.enrollments) + (SELECT count(*) FROM public.enrollment_invoices)
       + (SELECT count(*) FROM public.modules) INTO v_before;
  BEGIN
    DELETE FROM public.courses WHERE slug LIKE 'test-618-%';
    RAISE EXCEPTION 'FAIL: courses deleted together';
  EXCEPTION WHEN SQLSTATE 'P0001' THEN
    GET STACKED DIAGNOSTICS v_hint = PG_EXCEPTION_HINT;
    IF v_hint NOT IN ('has_purchases', 'has_open_payment') THEN RAISE; END IF;
  END;
  SELECT (SELECT count(*) FROM public.payments) + (SELECT count(*) FROM public.service_purchases)
       + (SELECT count(*) FROM public.enrollments) + (SELECT count(*) FROM public.enrollment_invoices)
       + (SELECT count(*) FROM public.modules) INTO v_after;
  IF v_before <> v_after THEN RAISE EXCEPTION 'FAIL: rows lost: % -> %', v_before, v_after; END IF;
  RAISE NOTICE 'OK a refused deletion removes nothing';

  PERFORM public.purge_expired_data();
  RAISE NOTICE 'OK the nightly purge works as before';
END $$;

-- ── 5. Access ────────────────────────────────────────────────────────────────
DO $$
DECLARE n int; v text;
BEGIN
  INSERT INTO public.course_instructors (course_id, user_id)
  SELECT id, 'a0000000-0000-4000-8000-000000000004' FROM t_item WHERE name = 'course payment paid';
  -- RLS hides the row from the deletion before the trigger is reached, so nobody learns about purchases.
  FOREACH n IN ARRAY ARRAY[2, 4] LOOP
    IF pg_temp.remove_as('authenticated', n, 'course payment paid') <> 'nothing'
       OR pg_temp.remove_as('authenticated', n, 'service purchase paid') <> 'nothing'
       OR pg_temp.remove_as('authenticated', n, 'event paid') <> 'nothing'
    THEN RAISE EXCEPTION 'FAIL: person % reached the deletion', n; END IF;
  END LOOP;
  RAISE NOTICE 'OK others cannot delete, and are not told that there are purchases';

  FOREACH v IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF has_function_privilege(v, 'public.keep_purchased_item()', 'EXECUTE') THEN RAISE EXCEPTION 'FAIL: % may run the function', v; END IF;
  END LOOP;
  RAISE NOTICE 'OK the trigger function is closed';

  -- Unpublishing, which admin suggests, still works and keeps the records.
  PERFORM set_config('request.jwt.claims', '{"sub":"a0000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
  SET LOCAL ROLE authenticated;
  UPDATE public.courses SET is_published = false WHERE title = 'course payment paid';
  GET DIAGNOSTICS n = ROW_COUNT;
  RESET ROLE;
  IF n <> 1 THEN RAISE EXCEPTION 'FAIL: unpublish'; END IF;
  RAISE NOTICE 'OK a course with purchases can be unpublished';
END $$;

ROLLBACK;
