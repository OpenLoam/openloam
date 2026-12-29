-- SQL test: purchase records are deleted after 7 years or more, only when switched on (migration 20261226140000).
-- Runs locally against a fresh throwaway database (never against production), see supabase/README.md:
--   npm run test:db -- --container supabase_db_<project_id> purge_purchase_records
-- Everything happens in a transaction that is rolled back. Every check prints "OK ..." (NOTICE)
-- or raises an error that stops the script.

BEGIN;

SET LOCAL TimeZone = 'UTC';

INSERT INTO auth.users (id, email, instance_id, aud, role) VALUES
  ('a6260000-0000-4000-8000-000000000001', 'buyer626@test.invalid', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated'),
  ('a6260000-0000-4000-8000-000000000002', 'admin626@test.invalid', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated');
INSERT INTO public.profiles (id, email) VALUES
  ('a6260000-0000-4000-8000-000000000001', 'buyer626@test.invalid'),
  ('a6260000-0000-4000-8000-000000000002', 'admin626@test.invalid') ON CONFLICT (id) DO NOTHING;
UPDATE public.profiles SET is_admin = true WHERE id = 'a6260000-0000-4000-8000-000000000002';

-- c = the limit for 7 years: the start of 1 January in Sweden. old = the last second of the year before.
CREATE TEMP TABLE t AS SELECT c, c - interval '1 second' AS old, (c AT TIME ZONE 'Europe/Stockholm')::date AS day
  FROM (SELECT public._purchase_cutoff(7) AS c) x;

-- ── Test data ────────────────────────────────────────────────────────────────
INSERT INTO public.courses (id, title, slug, is_published, is_free)
SELECT ('c6260000-0000-4000-8000-00000000000' || n)::uuid, 'K626-' || n, 'k626-' || n, true, false FROM generate_series(1, 8) n;
INSERT INTO public.cohorts (id, course_id, name, start_date)
SELECT ('ca626000-0000-4000-8000-00000000000' || n)::uuid, ('c6260000-0000-4000-8000-00000000000' || n)::uuid, 'O', '2020-01-01' FROM generate_series(1, 7) n;
INSERT INTO public.modules (id, course_id, title) VALUES
  ('d6260000-0000-4000-8000-000000000001', 'c6260000-0000-4000-8000-000000000001', 'M');
INSERT INTO public.lessons (id, module_id, title) VALUES
  ('d6260000-0000-4000-8000-000000000002', 'd6260000-0000-4000-8000-000000000001', 'L');
INSERT INTO public.services (id, title, slug, is_published)
SELECT ('5e260000-0000-4000-8000-00000000000' || n)::uuid, 'S626-' || n, 's626-' || n, true FROM generate_series(1, 9) n;

INSERT INTO public.payments (id, user_id, course_id, stripe_session_id, amount_cents, purchase_type, status, created_at, completed_at, refunded_at)
SELECT ('b6260000-0000-4000-8000-0000000000' || nr)::uuid, usr, crs, 'cs_626_' || nr, 10000, typ, st, created, done, refunded
FROM t, LATERAL (VALUES
  ('01', 'a6260000-0000-4000-8000-000000000001'::uuid, 'c6260000-0000-4000-8000-000000000001'::uuid, 'course', 'completed', old, old, NULL::timestamptz),
  ('02', 'a6260000-0000-4000-8000-000000000001', NULL, 'course',  'completed', old, c, NULL),        -- paid on 1 January
  ('03', 'a6260000-0000-4000-8000-000000000001', NULL, 'service', 'refunded',  old, old, c),         -- refunded the year after
  ('04', NULL, NULL, 'service', 'pending',   old, NULL, NULL),                                       -- abandoned
  ('05', NULL, 'c6260000-0000-4000-8000-000000000008', 'course',  'completed', old, old, NULL),      -- account deleted
  ('06', NULL, NULL, 'service', 'refunded',  old, old, old),
  ('07', NULL, NULL, 'event',   'refunded',  old - interval '1 year', old - interval '1 year', c),   -- event, refunded late
  ('08', NULL, NULL, 'service', 'completed', now(), now(), NULL)
) AS v(nr, usr, crs, typ, st, created, done, refunded);

INSERT INTO public.service_purchases (id, service_id, user_id, stripe_session_id, payment_status, amount_paid_cents, created_at, paid_at, coupon_code)
SELECT ('f6260000-0000-4000-8000-0000000000' || nr)::uuid, ('5e260000-0000-4000-8000-00000000000' || svc)::uuid, usr, ses, st, 10000, created, paid, 'K'
FROM t, LATERAL (VALUES
  ('01', 1, 'a6260000-0000-4000-8000-000000000001'::uuid, 'cs_626_s1', 'paid', old, old),            -- account exists: access
  ('02', 1, NULL, 'cs_626_s2', 'paid', old, old),                                                    -- account deleted
  ('03', 2, 'a6260000-0000-4000-8000-000000000001', 'cs_626_03', 'refunded', old, old),              -- its payment is kept
  ('04', 3, 'a6260000-0000-4000-8000-000000000001', NULL, 'refunded', old, old),
  ('05', 4, 'a6260000-0000-4000-8000-000000000001', NULL, 'paid', NULL, NULL)                        -- no date at all
) AS v(nr, svc, usr, ses, st, created, paid);

INSERT INTO public.service_purchases (id, service_id, user_id, payment_status, created_at, paid_at, cancelled_at, invoice_sent_at, amount_paid_cents,
                                      invoice_company_name, invoice_org_nr, invoice_address, invoice_email, invoice_reference, net_amount_cents, tax_rate, tax_amount_cents)
SELECT ('f6260000-0000-4000-8000-0000000000' || nr)::uuid, ('5e260000-0000-4000-8000-00000000000' || svc)::uuid, 'a6260000-0000-4000-8000-000000000001',
       st, old, paid, cancelled, sent, NULL, 'X AB', '1', 'X', 'x@test.invalid', 'Kim', 8000, 25, 2000
FROM t, LATERAL (VALUES
  ('11', 5, 'invoiced',  NULL::timestamptz, NULL::timestamptz, day - 1),                             -- never paid
  ('12', 6, 'paid',      old, NULL, day - 1),                                                        -- account exists: access
  ('13', 7, 'cancelled', NULL, old, day - 1),
  ('14', 8, 'cancelled', NULL, c, day - 1),                                                          -- cancelled the year after
  ('15', 9, 'paid',      old, NULL, day)                                                             -- sent on 1 January
) AS v(nr, svc, st, paid, cancelled, sent);

INSERT INTO public.enrollments (id, user_id, course_id, cohort_id, payment_status, status_before_removal, removed_at, enrolled_at, paid_at, amount_paid_cents)
SELECT ('e6260000-0000-4000-8000-00000000000' || n)::uuid, 'a6260000-0000-4000-8000-000000000001', ('c6260000-0000-4000-8000-00000000000' || n)::uuid,
       ('ca626000-0000-4000-8000-00000000000' || n)::uuid, st, before, CASE WHEN st = 'removed' THEN old END, old, paid, 10000
FROM t, LATERAL (VALUES
  (1, 'paid',      NULL,       old),
  (2, 'invoiced',  NULL,       NULL::timestamptz),
  (3, 'removed',   'invoiced', NULL),
  (4, 'removed',   'paid',     old),
  (5, 'paid',      NULL,       c),                                                                   -- paid the year after
  (6, 'cancelled', NULL,       NULL),
  (7, 'pending',   NULL,       NULL)                                                                 -- unclear: kept
) AS v(n, st, before, paid);
INSERT INTO public.lesson_progress (user_id, lesson_id) VALUES
  ('a6260000-0000-4000-8000-000000000001', 'd6260000-0000-4000-8000-000000000002');

INSERT INTO public.enrollment_invoices (enrollment_id, created_at, invoice_company_name, invoice_org_nr, invoice_address, invoice_email,
                                        net_amount_cents, tax_rate, tax_amount_cents, invoice_number, cancelled_at)
SELECT ('e6260000-0000-4000-8000-00000000000' || n)::uuid, old, 'X AB', '1', 'X', 'x@test.invalid', 8000, 25, 2000, 'E' || n, CASE WHEN n = 6 THEN old END
FROM t, generate_series(1, 7) n;
-- Invoices whose enrolment is deleted.
INSERT INTO public.enrollment_invoices (enrollment_id, created_at, invoice_company_name, invoice_org_nr, invoice_address,
                                        net_amount_cents, tax_rate, tax_amount_cents, invoice_number, detached_at, payment_status, paid_at, invoice_sent_at)
SELECT gen_random_uuid(), old, 'X AB', '1', 'X', 8000, 25, 2000, nr, now(), st, paid, sent
FROM t, LATERAL (VALUES ('D1', 'paid', old, day - 1), ('D2', 'invoiced', NULL::timestamptz, day - 1), ('D3', 'paid', c, day - 1),
                        ('D4', 'paid', old, day)) AS v(nr, st, paid, sent);                                  -- sent on 1 January

-- Events: 1 old, 2 old but moved to a coming date, 3 on 1 January.
INSERT INTO public.events (id, title, event_type, start_time, is_published, price_type, price_cents)
SELECT ('e7260000-0000-4000-8000-00000000000' || n)::uuid, 'T626', 'single', at, true, 'paid', 10000
FROM t, LATERAL (VALUES (1, old - interval '6 hours'), (2, now() + interval '1 month'), (3, c + interval '18 hours')) AS v(n, at);
INSERT INTO public.event_signups (id, event_id, event_date, user_id, payment_status, stripe_session_id, amount_paid_cents, created_at)
SELECT ('b7260000-0000-4000-8000-00000000000' || nr)::uuid, ('e7260000-0000-4000-8000-00000000000' || ev)::uuid, d,
       ('a6260000-0000-4000-8000-00000000000' || usr)::uuid, st, ses, 10000, old - interval '2 months'
FROM t, LATERAL (VALUES
  (1, 1, day - 1, 1, 'paid',     'cs_626_e1'),
  (2, 1, day - 1, 2, 'refunded', 'cs_626_07'),                                                       -- its payment is kept
  (3, 2, day - 1, 1, 'paid',     'cs_626_e3'),
  (4, 3, day,     1, 'paid',     'cs_626_e4')
) AS v(nr, ev, d, usr, st, ses);

INSERT INTO public.instructor_statements (id, instructor_id, status, payment_method, fee_count, currency, net_amount_cents, created_at, paid_at, cancelled_at,
                                          invoice_company_name, invoice_org_nr, invoice_address, invoice_email, invoice_sent_at)
SELECT ('57260000-0000-4000-8000-00000000000' || n)::uuid, 'a6260000-0000-4000-8000-000000000002', st, 'invoice', 1, 'SEK', 100, old, paid, cancelled, 'X', '1', 'X', 'x@test.invalid', sent
FROM t, LATERAL (VALUES (1, 'paid', old, NULL::timestamptz, day - 1), (2, 'invoiced', NULL, NULL, day - 1), (3, 'cancelled', NULL, old, NULL),
                        (4, 'paid', c, NULL, day - 1), (5, 'paid', old, NULL, day)) AS v(n, st, paid, cancelled, sent);
INSERT INTO public.instructor_fees (id, enrollment_id, instructor_id, amount_cents, currency, status, statement_id, created_at)
SELECT ('fe260000-0000-4000-8000-00000000000' || n)::uuid, enr::uuid, 'a6260000-0000-4000-8000-000000000002', 100, 'SEK', st, stm::uuid, old
FROM t, LATERAL (VALUES
  (1, 'e6260000-0000-4000-8000-000000000001', 'paid',   '57260000-0000-4000-8000-000000000001'),     -- the enrolment exists
  (2, NULL,                                   'paid',   '57260000-0000-4000-8000-000000000001'),
  (3, NULL,                                   'billed', '57260000-0000-4000-8000-000000000002'),
  (4, NULL,                                   'pending', NULL),
  (5, NULL,                                   'credited', NULL),
  (6, NULL,                                   'paid',   '57260000-0000-4000-8000-000000000004')      -- the statement is kept
) AS v(n, enr, st, stm);

-- Everything that belongs to a purchase, to compare before and after.
CREATE FUNCTION pg_temp.all_rows() RETURNS TABLE (tab text, r jsonb) LANGUAGE sql AS $$
  SELECT 'payments', to_jsonb(x) FROM public.payments x
  UNION ALL SELECT 'service_purchases', to_jsonb(x) FROM public.service_purchases x
  UNION ALL SELECT 'enrollment_invoices', to_jsonb(x) FROM public.enrollment_invoices x
  UNION ALL SELECT 'event_signups', to_jsonb(x) FROM public.event_signups x
  UNION ALL SELECT 'instructor_statements', to_jsonb(x) FROM public.instructor_statements x
  UNION ALL SELECT 'instructor_fees', to_jsonb(x) FROM public.instructor_fees x
  UNION ALL SELECT 'enrollments', to_jsonb(x) FROM public.enrollments x
  UNION ALL SELECT 'lesson_progress', to_jsonb(x) FROM public.lesson_progress x
$$;
CREATE TEMP TABLE before AS SELECT * FROM pg_temp.all_rows();
CREATE FUNCTION pg_temp.unchanged() RETURNS boolean LANGUAGE sql AS $$
  SELECT NOT EXISTS (SELECT * FROM before EXCEPT SELECT * FROM pg_temp.all_rows())
     AND NOT EXISTS (SELECT * FROM pg_temp.all_rows() EXCEPT SELECT * FROM before)
$$;

-- ── Checks ───────────────────────────────────────────────────────────────────
DO $t$
DECLARE
  r jsonb;
  v text;
  v_counts text;
BEGIN
  -- The limit: a purchase in 2026 is kept through 2033.
  IF public._purchase_cutoff(7, '2033-12-31 23:59:59+00') <> '2026-01-01 00:00:00+01'
     OR public._purchase_cutoff(7, '2034-01-01 00:00:00+00') <> '2027-01-01 00:00:00+01' THEN
    RAISE EXCEPTION 'wrong limit around New Year';
  END IF;
  -- Already 2034 in Sweden but not in UTC: still kept.
  IF public._purchase_cutoff(7, '2034-01-01 00:30:00+01') <> '2026-01-01 00:00:00+01' THEN RAISE EXCEPTION 'too early at New Year'; END IF;
  RAISE NOTICE 'OK 1: records from 2026 are kept through 2033 and can go from 1 January 2034 (UTC)';
  IF public._purchase_cutoff(8, '2034-06-01+00') <> '2026-01-01 00:00:00+01'
     OR public._purchase_cutoff(6) IS NOT NULL OR public._purchase_cutoff(0) IS NOT NULL OR public._purchase_cutoff(-7) IS NOT NULL
     OR public._purchase_cutoff(51) IS NOT NULL OR public._purchase_cutoff(NULL) IS NOT NULL
     OR EXISTS (SELECT 1 FROM public._old_purchase_records(NULL)) THEN
    RAISE EXCEPTION 'a number of years outside 7-50 gives a limit';
  END IF;
  RAISE NOTICE 'OK 2: more years can be chosen, fewer than 7 give no limit at all';

  IF EXISTS (SELECT 1 FROM public.admin_settings WHERE key = 'purchase_retention') THEN RAISE EXCEPTION 'the migration sets the switch'; END IF;
  r := public.purge_expired_data();
  IF r->'purchases' <> '{"enabled": false}'::jsonb OR NOT pg_temp.unchanged() THEN RAISE EXCEPTION 'something was deleted while off: %', r; END IF;
  RAISE NOTICE 'OK 3: off by default, nothing is deleted';

  FOREACH v IN ARRAY ARRAY['', 'true', '7', 'null', '[]', '{"v":1', '{}', '{"v":1,"years":7}', '{"v":1,"enabled":false,"years":7}',
      '{"v":1,"enabled":"true","years":7}', '{"v":1,"enabled":true}', '{"v":1,"enabled":true,"years":null}', '{"v":1,"enabled":true,"years":"7"}',
      '{"v":1,"enabled":true,"years":6}', '{"v":1,"enabled":true,"years":0}', '{"v":1,"enabled":true,"years":-7}', '{"v":1,"enabled":true,"years":7.5}',
      '{"v":1,"enabled":true,"years":51}', '{"v":1,"enabled":true,"years":1e9}', '{"v":2,"enabled":true,"years":7}', '{"enabled":true,"years":7}'] LOOP
    INSERT INTO public.admin_settings (key, value) VALUES ('purchase_retention', v) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value;
    r := public.purge_expired_data();
    IF r->'purchases' <> '{"enabled": false}'::jsonb OR NOT pg_temp.unchanged() THEN RAISE EXCEPTION 'deleted with the setting %: %', v, r; END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM public.purchase_purge_log) THEN RAISE EXCEPTION 'a run that did nothing was logged'; END IF;
  RAISE NOTICE 'OK 4: a broken setting, or fewer than 7 years, deletes nothing';

  SELECT string_agg(c.kind || ' ' || c.action || ' ' || c.row_count, ', ') INTO v_counts FROM public._purchase_purge_counts(7) c WHERE c.row_count > 0;
  IF v_counts <> 'payments delete 4, service_purchases delete 3, service_purchases clear 2, enrollment_invoices delete 4, '
     || 'event_signups delete 1, instructor_statements delete 2, instructor_fees delete 2, service_purchases keep 1, '
     || 'enrollment_invoices keep 4, event_signups keep 1, instructor_statements keep 1, instructor_fees keep 1' THEN
    RAISE EXCEPTION 'wrong count: %', v_counts;
  END IF;
  IF (SELECT c.newest FROM public._purchase_purge_counts(7) c WHERE c.kind = 'payments') <> (SELECT day - 1 FROM t) THEN RAISE EXCEPTION 'wrong date in the count'; END IF;
  IF NOT pg_temp.unchanged() THEN RAISE EXCEPTION 'the count changed something'; END IF;
  RAISE NOTICE 'OK 5: the count is right and changes nothing';

  UPDATE public.admin_settings SET value = '{"v":1,"enabled":true,"years":8}' WHERE key = 'purchase_retention';
  r := public.purge_expired_data();
  IF NOT pg_temp.unchanged() OR (r->'purchases'->>'years')::int <> 8 THEN RAISE EXCEPTION '8 years deleted records of 7 years: %', r; END IF;
  RAISE NOTICE 'OK 6: with 8 years, the records of the seventh year are kept';

  UPDATE public.admin_settings SET value = '{"v":1,"enabled":true,"years":7}' WHERE key = 'purchase_retention';
  r := public.purge_expired_data()->'purchases';
  IF r <> '{"enabled": true, "years": 7, "payments_deleted": 4, "service_purchases_deleted": 3, "service_purchases_cleared": 2, "enrollment_invoices_deleted": 4,
            "event_signups_deleted": 1, "instructor_statements_deleted": 2, "instructor_fees_deleted": 2}'::jsonb THEN
    RAISE EXCEPTION 'wrong result: %', r;
  END IF;
  RAISE NOTICE 'OK 7: switched on, the run does exactly what the count said';

  SELECT string_agg(right(id::text, 2), ' ' ORDER BY id) INTO v FROM public.payments;
  IF v <> '02 03 07 08' THEN RAISE EXCEPTION 'wrong payments left: %', v; END IF;
  RAISE NOTICE 'OK 8: payments go by their latest event: paid or refunded on 1 January is kept, 31 December is not';

  SELECT string_agg(right(id::text, 2), ' ' ORDER BY id) INTO v FROM public.service_purchases;
  IF v <> '01 03 05 11 12 14 15' THEN RAISE EXCEPTION 'wrong service purchases left: %', v; END IF;
  RAISE NOTICE 'OK 9: kept: unpaid invoice, invoice sent or cancelled later, purchase whose payment is kept, purchase without a date';

  IF (SELECT count(*) FROM public.service_purchases s, t
       WHERE right(s.id::text, 2) IN ('01', '12') AND s.payment_status = 'paid' AND s.user_id IS NOT NULL AND s.service_id IS NOT NULL AND s.paid_at = t.old
         AND s.amount_paid_cents IS NULL AND s.stripe_session_id IS NULL AND s.coupon_code IS NULL
         AND s.invoice_company_name IS NOT DISTINCT FROM CASE right(s.id::text, 2) WHEN '12' THEN '' END
         AND s.invoice_org_nr IS NULL AND s.invoice_address IS NULL AND s.invoice_email IS NULL AND s.invoice_reference IS NULL AND s.net_amount_cents IS NULL) <> 2
     OR EXISTS (SELECT 1 FROM public.invoice_orders o WHERE right(o.id::text, 2) = '12' AND o.kind = 'service') THEN
    RAISE EXCEPTION 'a paid service was not cleared correctly';
  END IF;
  IF (SELECT count(*) FROM public.invoice_orders o WHERE o.kind = 'service') <> 3 THEN RAISE EXCEPTION 'wrong service invoices in the list'; END IF;
  RAISE NOTICE 'OK 10: the account exists: the buyer still has the service, without amounts and invoice details';

  SELECT string_agg(invoice_number, ' ' ORDER BY invoice_number) INTO v FROM public.enrollment_invoices;
  IF v <> 'D2 D3 D4 E2 E3 E5 E7' THEN RAISE EXCEPTION 'wrong course invoices left: %', v; END IF;
  RAISE NOTICE 'OK 11: course invoices: unpaid ones are kept, also for a removed participant and a deleted enrolment';
  IF EXISTS (SELECT * FROM before WHERE tab IN ('enrollments', 'lesson_progress') EXCEPT SELECT * FROM pg_temp.all_rows()) THEN
    RAISE EXCEPTION 'an enrolment or progress changed';
  END IF;
  RAISE NOTICE 'OK 12: enrolments and progress are untouched, so nobody loses a course';

  SELECT string_agg(right(id::text, 1), ' ' ORDER BY id) INTO v FROM public.event_signups;
  IF v <> '2 3 4' THEN RAISE EXCEPTION 'wrong sign-ups left: %', v; END IF;
  RAISE NOTICE 'OK 13: paid sign-ups: kept for a moved event, an event on 1 January and a late refund';

  SELECT string_agg(right(id::text, 1), ' ' ORDER BY id) INTO v FROM public.instructor_statements;
  IF v <> '2 4 5' THEN RAISE EXCEPTION 'wrong statements left: %', v; END IF;
  SELECT string_agg(right(id::text, 1) || status, ' ' ORDER BY id) INTO v FROM public.instructor_fees;
  IF v <> '1paid 3billed 4pending 6paid' THEN RAISE EXCEPTION 'wrong fees left: %', v; END IF;
  RAISE NOTICE 'OK 14: statements go, unpaid ones are kept, and a paid fee stays while the enrolment exists';

  IF (SELECT count(*) FROM public.purchase_purge_log l WHERE l.years = 7 AND l.result = r - 'enabled' - 'years') <> 1
     OR (SELECT count(*) FROM public.purchase_purge_log) <> 1 THEN
    RAISE EXCEPTION 'wrong log';
  END IF;
  DELETE FROM before; INSERT INTO before SELECT * FROM pg_temp.all_rows();
  PERFORM public.purge_expired_data();
  IF NOT pg_temp.unchanged() OR (SELECT count(*) FROM public.purchase_purge_log) <> 1 THEN RAISE EXCEPTION 'the second run did more'; END IF;
  RAISE NOTICE 'OK 15: the run is logged once, and a second run does nothing';

  -- A newer card purchase of the same services is refunded: the filter in stripe-webhook/handle.ts.
  INSERT INTO public.service_purchases (id, service_id, user_id, stripe_session_id, payment_status, amount_paid_cents) VALUES
    ('f6260000-0000-4000-8000-000000000021', '5e260000-0000-4000-8000-000000000006', 'a6260000-0000-4000-8000-000000000001', 'cs_626_new', 'paid', 10000);
  BEGIN
    UPDATE public.service_purchases SET payment_status = 'refunded'
     WHERE user_id = 'a6260000-0000-4000-8000-000000000001' AND service_id = '5e260000-0000-4000-8000-000000000006'
       AND payment_status IN ('paid', 'pending') AND invoice_company_name IS NULL;
    PERFORM public.purge_expired_data();
    SELECT string_agg(right(id::text, 2) || payment_status, ' ' ORDER BY id) INTO v FROM public.service_purchases
     WHERE service_id = '5e260000-0000-4000-8000-000000000006';
    IF v IS DISTINCT FROM '12paid 21refunded' THEN RAISE EXCEPTION 'a refund reached the cleared invoice purchase: %', v; END IF;
    -- Account deleted: that filter then goes by Stripe session, which a cleared purchase no longer has.
    UPDATE public.service_purchases SET user_id = NULL WHERE right(id::text, 2) IN ('01', '12');
    UPDATE public.service_purchases SET payment_status = 'refunded'
     WHERE stripe_session_id = 'cs_626_new' AND service_id = '5e260000-0000-4000-8000-000000000001'
       AND payment_status IN ('paid', 'pending') AND invoice_company_name IS NULL;
    IF FOUND THEN RAISE EXCEPTION 'a refund reached the cleared card purchase'; END IF;
    RAISE EXCEPTION USING ERRCODE = 'ZZ626';
  EXCEPTION WHEN SQLSTATE 'ZZ626' THEN NULL;  -- undo
  END;
  DELETE FROM public.service_purchases WHERE right(id::text, 2) = '21';
  RAISE NOTICE 'OK 15b: a refund of a newer card purchase does not reach a cleared invoice purchase';

  DELETE FROM public.courses WHERE id = 'c6260000-0000-4000-8000-000000000008';
  DELETE FROM auth.users WHERE id = 'a6260000-0000-4000-8000-000000000001';
  PERFORM public.purge_expired_data();
  SELECT string_agg(right(id::text, 2), ' ' ORDER BY id) INTO v FROM public.service_purchases;
  IF v <> '03 05 11 14 15' THEN RAISE EXCEPTION 'the cleared purchases remain without an account: %', v; END IF;
  IF EXISTS (SELECT 1 FROM public.instructor_fees WHERE right(id::text, 1) = '1') THEN RAISE EXCEPTION 'the paid fee remains without its enrolment'; END IF;
  RAISE NOTICE 'OK 16: when the account is deleted, the rest goes the next night; a course without purchases can be deleted';

  UPDATE public.payments SET status = 'refunded' WHERE right(id::text, 2) = '08';
  IF (SELECT refunded_at FROM public.payments WHERE right(id::text, 2) = '08') IS DISTINCT FROM now()
     OR (SELECT refunded_at FROM public.payments WHERE right(id::text, 2) = '03') IS DISTINCT FROM (SELECT c FROM t) THEN
    RAISE EXCEPTION 'refunded_at is wrong';
  END IF;
  UPDATE public.payments SET refunded_at = refunded_at - interval '1 year' WHERE right(id::text, 2) = '08';
  UPDATE public.payments SET status = 'completed' WHERE right(id::text, 2) = '08';
  UPDATE public.payments SET status = 'refunded' WHERE right(id::text, 2) = '08';
  IF (SELECT refunded_at FROM public.payments WHERE right(id::text, 2) = '08') IS DISTINCT FROM now() THEN RAISE EXCEPTION 'a second refund kept the first time'; END IF;
  RAISE NOTICE 'OK 17: a refund gets its time, an earlier one keeps it, and a row refunded again gets a new one';

  FOREACH v IN ARRAY ARRAY['public._purchase_retention_years()', 'public._purchase_cutoff(integer, timestamptz)', 'public._old_purchase_records(timestamptz)',
                           'public._purchase_purge_counts(integer)', 'public._purge_purchase_records()', 'public.purge_expired_data()'] LOOP
    IF has_function_privilege('anon', v, 'EXECUTE') OR has_function_privilege('authenticated', v, 'EXECUTE')
       OR NOT has_function_privilege('service_role', v, 'EXECUTE') THEN
      RAISE EXCEPTION 'wrong EXECUTE privileges on %', v;
    END IF;
  END LOOP;
  IF has_function_privilege('anon', 'public.preview_purchase_purge(integer)', 'EXECUTE') THEN RAISE EXCEPTION 'anon can count'; END IF;
  IF has_table_privilege('anon', 'public.purchase_purge_log', 'SELECT') OR has_table_privilege('authenticated', 'public.purchase_purge_log', 'INSERT, UPDATE, DELETE') THEN
    RAISE EXCEPTION 'wrong privileges on the log';
  END IF;
  RAISE NOTICE 'OK 18: only service_role may delete';
END
$t$;

-- As an admin and as another account.
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"a6260000-0000-4000-8000-000000000002","role":"authenticated"}', true);
DO $t$
BEGIN
  IF (SELECT count(*) FROM public.preview_purchase_purge(7)) <> 12 OR (SELECT count(*) FROM public.purchase_purge_log) <> 2 THEN
    RAISE EXCEPTION 'admin cannot see the count or the log';
  END IF;
  BEGIN
    PERFORM public.preview_purchase_purge(6);
    RAISE EXCEPTION 'counted with 6 years';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  PERFORM set_config('request.jwt.claims', '{"sub":"a6260000-0000-4000-8000-000000000009","role":"authenticated"}', true);
  IF EXISTS (SELECT 1 FROM public.purchase_purge_log) THEN RAISE EXCEPTION 'others can see the log'; END IF;
  BEGIN
    PERFORM public.preview_purchase_purge(7);
    RAISE EXCEPTION 'others can count';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  RAISE NOTICE 'OK 19: only an admin sees the count and the log';
END
$t$;
RESET ROLE;

-- The purge as the role the edge function uses.
SET LOCAL ROLE service_role;
SELECT public.purge_expired_data()->'purchases'->>'enabled' AS as_service_role;
RESET ROLE;

ROLLBACK;
