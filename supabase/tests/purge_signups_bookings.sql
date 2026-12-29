-- SQL test: purging of event sign-ups and service bookings (migration 20261225140000).
-- Runs locally against a fresh throwaway database (never against production), see supabase/README.md:
--   npm run test:db -- --container supabase_db_<project_id> purge_signups_bookings
-- Everything happens in a transaction that is rolled back. Every check prints "OK ..." (NOTICE)
-- or raises an error that stops the script.

BEGIN;

-- As in production: the session runs in UTC, so a missing Stockholm conversion shows.
SET LOCAL TimeZone = 'UTC';

INSERT INTO auth.users (id, email, instance_id, aud, role) VALUES
  ('a5920000-0000-4000-8000-000000000001', 'one592@test.invalid', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated'),
  ('a5920000-0000-4000-8000-000000000002', 'two592@test.invalid', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated');
INSERT INTO public.profiles (id, email) VALUES
  ('a5920000-0000-4000-8000-000000000001', 'one592@test.invalid'),
  ('a5920000-0000-4000-8000-000000000002', 'two592@test.invalid') ON CONFLICT (id) DO NOTHING;

-- Dates are counted in Stockholm time, as in the purge.
CREATE TEMP TABLE d AS SELECT (now() AT TIME ZONE 'Europe/Stockholm')::date AS today;

-- Events: 1 old, 2 exactly at the limit, 3 one day past the limit, 4 old but moved to a later date,
-- 5 old start with a recent end, 6 weekly series that started long ago, 7 old, paid, 8 old and unpublished,
-- 9 a weekly series whose first session was moved to a recent date.
INSERT INTO public.events (id, title, event_type, recurrence_rule, start_time, end_time, is_published, price_type, price_cents)
SELECT ('e5920000-0000-4000-8000-00000000000' || n)::uuid, 'E592-' || n, typ, rule,
       (day + time '18:00') AT TIME ZONE 'Europe/Stockholm', (end_day + time '20:00') AT TIME ZONE 'Europe/Stockholm',
       published, price_type, price
FROM d, LATERAL (VALUES
  (1, 'single',    NULL,     (today - interval '13 months')::date, NULL::date, true, 'free', NULL::int),
  (2, 'single',    NULL,     (today - interval '12 months')::date, NULL, true, 'free', NULL),
  (3, 'single',    NULL,     (today - interval '12 months')::date - 1, NULL, true, 'free', NULL),
  (4, 'single',    NULL,     (today + interval '1 month')::date, NULL, true, 'free', NULL),
  (5, 'single',    NULL,     (today - interval '13 months')::date, (today - interval '11 months')::date, true, 'free', NULL),
  (6, 'recurring', 'weekly', (today - interval '30 months')::date, NULL, true, 'free', NULL),
  (7, 'single',    NULL,     (today - interval '20 months')::date, NULL, true, 'paid', 20000),
  (8, 'single',    NULL,     (today - interval '13 months')::date, NULL, false, 'free', NULL),
  (9, 'recurring', 'weekly', (today - interval '1 month')::date, NULL, true, 'free', NULL)
) AS v(n, typ, rule, day, end_day, published, price_type, price);

-- Ends at 00:30 in Stockholm on the limit day, which is still the day before in UTC.
INSERT INTO public.events (id, title, event_type, start_time, end_time, is_published)
SELECT 'e5920000-0000-4000-8000-00000000000a', 'E592-a', 'single',
       (limit_day - 1 + time '20:00') AT TIME ZONE 'Europe/Stockholm', (limit_day + time '00:30') AT TIME ZONE 'Europe/Stockholm', true
FROM (SELECT (today - interval '12 months')::date AS limit_day FROM d) l;

INSERT INTO public.event_signups (id, event_id, event_date, user_id, payment_status, stripe_session_id, amount_paid_cents)
SELECT ('b5920000-0000-4000-8000-0000000000' || nr)::uuid, ('e5920000-0000-4000-8000-00000000000' || ev)::uuid, day,
       ('a5920000-0000-4000-8000-00000000000' || usr)::uuid, status, session, amount
FROM d, LATERAL (VALUES
  ('01', 1, (today - interval '13 months')::date,     1, 'paid', NULL, 0),
  ('02', 2, (today - interval '12 months')::date,     1, 'paid', NULL, 0),
  ('03', 3, (today - interval '12 months')::date - 1, 1, 'paid', NULL, 0),
  ('04', 4, (today - interval '14 months')::date,     1, 'paid', NULL, 0),
  ('05', 5, (today - interval '13 months')::date,     1, 'paid', NULL, 0),
  ('06', 6, (today - interval '15 months')::date,     1, 'paid', NULL, 0),
  ('07', 6, (today - interval '2 months')::date,      1, 'paid', NULL, 0),
  ('08', 8, (today - interval '13 months')::date,     1, 'paid', NULL, 0),
  ('11', 7, (today - interval '20 months')::date,     1, 'paid',     'cs_592_paid',      20000),
  ('12', 7, (today - interval '20 months')::date,     2, 'refunded', 'cs_592_refunded',  20000),
  ('13', 7, (today - interval '20 months')::date + 1, 1, 'pending',  'cs_592_abandoned', 0),
  ('14', 7, (today - interval '20 months')::date + 1, 2, 'pending',  'cs_592_unmarked',  0),
  -- The payments row could not be saved (create-event-checkout-session only logs that): the sign-up is all there is.
  ('15', 7, (today - interval '20 months')::date + 2, 1, 'paid',     'cs_592_nopayment', 20000),
  ('09', 9, (today - interval '13 months')::date,     1, 'paid', NULL, 0),
  -- One row per sign of a purchase, where nothing else says so (16 gets its consent below).
  ('16', 7, (today - interval '20 months')::date + 3, 1, 'paid',     NULL, 0),
  ('17', 7, (today - interval '20 months')::date + 3, 2, 'paid',     NULL, 20000),
  ('18', 7, (today - interval '20 months')::date + 4, 1, 'paid',     'cs_592_onlysession', 0),
  ('19', 7, (today - interval '20 months')::date + 4, 2, 'refunded', NULL, 0),
  -- Checkouts that never led to a purchase.
  ('21', 7, (today - interval '20 months')::date + 5, 1, 'pending',  'cs_592_failed',  0),
  ('22', 7, (today - interval '20 months')::date + 5, 2, 'pending',  'cs_592_pending', 0)
) AS v(nr, ev, day, usr, status, session, amount);

INSERT INTO public.event_signups (id, event_id, event_date, user_id)
SELECT 'b5920000-0000-4000-8000-000000000010', 'e5920000-0000-4000-8000-00000000000a',
       (today - interval '12 months')::date - 1, 'a5920000-0000-4000-8000-000000000001' FROM d;
UPDATE public.event_signups SET withdrawal_consent_at = now() - interval '20 months'
WHERE id = 'b5920000-0000-4000-8000-000000000016';

INSERT INTO public.payments (user_id, stripe_session_id, amount_cents, purchase_type, status) VALUES
  ('a5920000-0000-4000-8000-000000000001', 'cs_592_paid',      20000, 'event', 'completed'),
  ('a5920000-0000-4000-8000-000000000002', 'cs_592_refunded',  20000, 'event', 'refunded'),
  ('a5920000-0000-4000-8000-000000000001', 'cs_592_abandoned', 20000, 'event', 'expired'),
  ('a5920000-0000-4000-8000-000000000002', 'cs_592_unmarked',  20000, 'event', 'completed'),
  ('a5920000-0000-4000-8000-000000000001', 'cs_592_failed',    20000, 'event', 'failed'),
  ('a5920000-0000-4000-8000-000000000002', 'cs_592_pending',   20000, 'event', 'pending');

INSERT INTO public.services (id, title, slug, is_published) VALUES
  ('c5920000-0000-4000-8000-000000000001', 'S592', 's592', true),
  ('c5920000-0000-4000-8000-000000000002', 'S592b', 's592b', true),
  ('c5920000-0000-4000-8000-000000000003', 'S592c', 's592c', true),
  ('c5920000-0000-4000-8000-000000000004', 'S592d', 's592d', true);

INSERT INTO public.service_purchases (id, service_id, user_id, payment_status, amount_paid_cents, created_at, paid_at) VALUES
  ('f5920000-0000-4000-8000-000000000001', 'c5920000-0000-4000-8000-000000000001', 'a5920000-0000-4000-8000-000000000001', 'paid', 50000, now() - interval '5 years', now() - interval '5 years'),
  ('f5920000-0000-4000-8000-000000000002', 'c5920000-0000-4000-8000-000000000001', 'a5920000-0000-4000-8000-000000000002', 'paid', 50000, now() - interval '2 years', now() - interval '2 years'),
  ('f5920000-0000-4000-8000-000000000003', 'c5920000-0000-4000-8000-000000000002', 'a5920000-0000-4000-8000-000000000002', 'pending', NULL, now() - interval '1 year', NULL);

-- Ordered long ago, paid two years ago and refunded; and an unpaid invoice.
INSERT INTO public.service_purchases (id, service_id, user_id, payment_status, amount_paid_cents, created_at, paid_at) VALUES
  ('f5920000-0000-4000-8000-000000000004', 'c5920000-0000-4000-8000-000000000003', 'a5920000-0000-4000-8000-000000000001', 'refunded', 50000, now() - interval '4 years', now() - interval '2 years');
INSERT INTO public.service_purchases (id, service_id, user_id, payment_status, created_at, invoice_company_name, invoice_org_nr,
                                      invoice_address, invoice_email, net_amount_cents, tax_rate, tax_amount_cents) VALUES
  ('f5920000-0000-4000-8000-000000000005', 'c5920000-0000-4000-8000-000000000004', 'a5920000-0000-4000-8000-000000000001', 'invoiced', now() - interval '2 years', 'X', '1', 'X', 'x@test.invalid', 40000, 25, 10000);

INSERT INTO public.service_bookings (id, service_id, user_id, name, email, status, booked_at, created_at) VALUES
  -- With a time: the time decides.
  ('d5920000-0000-4000-8000-000000000001', 'c5920000-0000-4000-8000-000000000001', 'a5920000-0000-4000-8000-000000000001', 'x', 'x@test.invalid', 'completed', now() - interval '3 years 1 day', now() - interval '4 years'),
  ('d5920000-0000-4000-8000-000000000002', 'c5920000-0000-4000-8000-000000000001', 'a5920000-0000-4000-8000-000000000001', 'x', 'x@test.invalid', 'completed', now() - interval '2 years 11 months', now() - interval '4 years'),
  -- Without a time: the day of the request.
  ('d5920000-0000-4000-8000-000000000003', 'c5920000-0000-4000-8000-000000000001', 'a5920000-0000-4000-8000-000000000001', 'x', 'x@test.invalid', 'pending', NULL, now() - interval '3 years 1 day'),
  ('d5920000-0000-4000-8000-000000000004', 'c5920000-0000-4000-8000-000000000001', 'a5920000-0000-4000-8000-000000000001', 'x', 'x@test.invalid', 'pending', NULL, now() - interval '2 years 11 months'),
  -- Without a time, but the same service was bought two years ago: kept. A checkout that was never paid does not count.
  ('d5920000-0000-4000-8000-000000000005', 'c5920000-0000-4000-8000-000000000001', 'a5920000-0000-4000-8000-000000000002', 'x', 'x@test.invalid', 'pending', NULL, now() - interval '4 years'),
  ('d5920000-0000-4000-8000-000000000006', 'c5920000-0000-4000-8000-000000000002', 'a5920000-0000-4000-8000-000000000002', 'x', 'x@test.invalid', 'pending', NULL, now() - interval '4 years'),
  -- Neither date: kept and reported. Neither account nor service: the day of the request.
  ('d5920000-0000-4000-8000-000000000007', 'c5920000-0000-4000-8000-000000000001', 'a5920000-0000-4000-8000-000000000001', 'x', 'x@test.invalid', 'pending', NULL, NULL),
  ('d5920000-0000-4000-8000-000000000008', NULL, NULL, 'x', 'x@test.invalid', 'cancelled', NULL, now() - interval '4 years'),
  -- Without a time, with a later payment that was refunded (09) and a later unpaid invoice (10): kept.
  ('d5920000-0000-4000-8000-000000000009', 'c5920000-0000-4000-8000-000000000003', 'a5920000-0000-4000-8000-000000000001', 'x', 'x@test.invalid', 'pending', NULL, now() - interval '4 years'),
  ('d5920000-0000-4000-8000-000000000010', 'c5920000-0000-4000-8000-000000000004', 'a5920000-0000-4000-8000-000000000001', 'x', 'x@test.invalid', 'pending', NULL, now() - interval '4 years');

CREATE TEMP TABLE before AS
  SELECT 'payments' AS t, to_jsonb(p) AS r FROM public.payments p
  UNION ALL SELECT 'service_purchases', to_jsonb(p) FROM public.service_purchases p;

DO $t$
DECLARE
  r jsonb;
  v text;
BEGIN
  r := public.purge_expired_data();

  SELECT string_agg(right(id::text, 2), ' ' ORDER BY id) INTO v FROM public.event_signups WHERE id::text LIKE 'b592%';
  IF EXISTS (SELECT 1 FROM public.event_signups WHERE right(id::text, 2) IN ('01', '03', '06', '08', '09') AND id::text LIKE 'b592%') THEN
    RAISE EXCEPTION 'an old free sign-up remains: %', v;
  END IF;
  RAISE NOTICE 'OK 1: free sign-ups more than 12 months after the event are deleted, also in a running series and for an unpublished event';
  IF v <> '02 04 05 07 10 11 12 14 15 16 17 18 19' THEN RAISE EXCEPTION 'wrong sign-ups left: %', v; END IF;
  RAISE NOTICE 'OK 2: sign-ups at the limit, for a moved event, for an event with a later end (also past midnight in Stockholm) and in a recent session are kept';
  RAISE NOTICE 'OK 3: each sign of a purchase is enough to keep a sign-up, checkouts without a payment are deleted';

  SELECT string_agg(right(id::text, 2), ' ' ORDER BY id) INTO v FROM public.service_bookings WHERE id::text LIKE 'd592%';
  IF v <> '02 04 05 07 09 10' THEN RAISE EXCEPTION 'wrong bookings left: %', v; END IF;
  RAISE NOTICE 'OK 4: bookings are deleted 3 years after the booked time, or after the request or a later purchase when there is no time';

  IF EXISTS ((SELECT 'payments' AS t, to_jsonb(p) AS r FROM public.payments p
              UNION ALL SELECT 'service_purchases', to_jsonb(p) FROM public.service_purchases p)
             EXCEPT SELECT * FROM before)
     OR EXISTS (SELECT * FROM before EXCEPT (SELECT 'payments', to_jsonb(p) FROM public.payments p
              UNION ALL SELECT 'service_purchases', to_jsonb(p) FROM public.service_purchases p)) THEN
    RAISE EXCEPTION 'payment records changed';
  END IF;
  RAISE NOTICE 'OK 5: payments and service_purchases are untouched';

  IF (r->>'event_signups_deleted')::int <> 8 OR (r->>'event_signups_kept_as_purchase')::int <> 8
     OR (r->>'event_signups_kept_moved_event')::int <> 3
     OR (r->>'service_bookings_deleted')::int <> 4 OR (r->>'service_bookings_without_date')::int <> 1 THEN
    RAISE EXCEPTION 'wrong counts: %', r;
  END IF;
  IF NOT r ?& ARRAY['leads_months', 'logs_months', 'leads_deleted', 'leads_anonymized', 'sent_emails_deleted',
                    'drip_reminder_sent_deleted', 'event_reminder_sent_deleted'] THEN
    RAISE EXCEPTION 'an earlier key is missing: %', r;
  END IF;
  RAISE NOTICE 'OK 6: the result counts the rows and keeps the earlier keys';

  r := public.purge_expired_data();
  IF (r->>'event_signups_deleted')::int <> 0 OR (r->>'service_bookings_deleted')::int <> 0 THEN
    RAISE EXCEPTION 'the second run deleted more: %', r;
  END IF;
  RAISE NOTICE 'OK 7: idempotent';

  -- Checked in the text: today's date differs between UTC and Stockholm only late in the evening, and more
  -- than 10,000 rows would make the test slow.
  IF pg_get_functiondef('public._expired_event_signups()'::regprocedure) NOT LIKE '%(now() AT TIME ZONE ''Europe/Stockholm'')::date%' THEN
    RAISE EXCEPTION 'today is not counted in Stockholm time';
  END IF;
  IF (SELECT count(*) FROM regexp_matches(pg_get_functiondef('public.purge_expired_data()'::regprocedure), 'LIMIT 10000\)', 'g')) <> 2 THEN
    RAISE EXCEPTION 'the purge has no limit of 10,000 rows for both tables';
  END IF;
  RAISE NOTICE 'OK 8: today is a Stockholm date and each run is limited to 10,000 rows per table';

  FOREACH v IN ARRAY ARRAY['public.purge_expired_data()', 'public._expired_event_signups()', 'public._expired_service_bookings()'] LOOP
    IF has_function_privilege('anon', v, 'EXECUTE') OR has_function_privilege('authenticated', v, 'EXECUTE')
       OR NOT has_function_privilege('service_role', v, 'EXECUTE') THEN
      RAISE EXCEPTION 'wrong EXECUTE privileges on %', v;
    END IF;
  END LOOP;
  RAISE NOTICE 'OK 9: only service_role may run the purge and its helpers';
END
$t$;

-- The purge as the role the edge function uses.
SET LOCAL ROLE service_role;
SELECT public.purge_expired_data() ? 'event_signups_deleted' AS as_service_role;
RESET ROLE;

ROLLBACK;
