-- SQL test for instructor fees (migration 20261212120000; payers per course 20261213100000).
-- Runs locally against `supabase start` (never against production):
--   docker exec -i supabase_db_<project_id> psql -U postgres -v ON_ERROR_STOP=1 -X < supabase/tests/instructor_fees.sql
-- Everything happens in a transaction that is rolled back. Every check prints "OK ..."
-- (NOTICE) or raises an error that stops the script.
--
-- People: admin, instructor A (course A, billed), instructor B (course B, not billed), participants 1–6.

BEGIN;

INSERT INTO auth.users (id, email, instance_id, aud, role)
SELECT ('b2000000-0000-4000-8000-0000000000' || n)::uuid, 'u' || n || '@fee.invalid',
       '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated'
  FROM unnest(ARRAY['01','02','03','11','12','13','14','15','16']) AS n;

INSERT INTO public.profiles (id, email)
SELECT id, email FROM auth.users WHERE email LIKE '%@fee.invalid'
ON CONFLICT (id) DO NOTHING;

UPDATE public.profiles SET is_admin = true      WHERE id = 'b2000000-0000-4000-8000-000000000001';
UPDATE public.profiles SET is_instructor = true WHERE id IN ('b2000000-0000-4000-8000-000000000002', 'b2000000-0000-4000-8000-000000000003');

INSERT INTO public.courses (id, title, slug, is_published, is_free) VALUES
  ('c2000000-0000-4000-8000-00000000000a', 'Avgift A', 'test-fee-a', true, true),
  ('c2000000-0000-4000-8000-00000000000b', 'Avgift B', 'test-fee-b', true, true);
INSERT INTO public.cohorts (id, course_id, name, start_date, is_default) VALUES
  ('f2000000-0000-4000-8000-00000000000a', 'c2000000-0000-4000-8000-00000000000a', 'Omgång A', current_date, true),
  ('f2000000-0000-4000-8000-00000000000b', 'c2000000-0000-4000-8000-00000000000b', 'Omgång B', current_date, true);
INSERT INTO public.course_instructors (course_id, user_id) VALUES
  ('c2000000-0000-4000-8000-00000000000a', 'b2000000-0000-4000-8000-000000000002'),
  ('c2000000-0000-4000-8000-00000000000b', 'b2000000-0000-4000-8000-000000000003');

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
    PERFORM set_config('request.jwt.claims', '', true);
    RETURN 'n=' || n;
  EXCEPTION WHEN OTHERS THEN
    RESET ROLE;
    PERFORM set_config('request.jwt.claims', '', true);
    RETURN 'fel ' || SQLSTATE || ': ' || SQLERRM;
  END;
END $$;
GRANT ALL ON FUNCTION pg_temp.as_user(uuid, text) TO PUBLIC;

-- Number of rows a role sees (SELECT count(*) …).
CREATE FUNCTION pg_temp.count_as(p_uid uuid, p_sql text) RETURNS bigint
LANGUAGE plpgsql AS $$
DECLARE n bigint;
BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  EXECUTE p_sql INTO n;
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', '', true);
  RETURN n;
END $$;
GRANT ALL ON FUNCTION pg_temp.count_as(uuid, text) TO PUBLIC;

CREATE FUNCTION pg_temp.check(p_ok boolean, p_label text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  IF p_ok IS NOT TRUE THEN RAISE EXCEPTION 'FAIL: %', p_label; END IF;
  RAISE NOTICE 'OK %', p_label;
END $$;

CREATE FUNCTION pg_temp.enroll(p_user text, p_course text, p_status text DEFAULT 'free') RETURNS uuid
LANGUAGE plpgsql AS $$
DECLARE v uuid;
BEGIN
  INSERT INTO public.enrollments (user_id, course_id, cohort_id, payment_status)
  VALUES (('b2000000-0000-4000-8000-0000000000' || p_user)::uuid,
          ('c2000000-0000-4000-8000-00000000000' || p_course)::uuid,
          ('f2000000-0000-4000-8000-00000000000' || p_course)::uuid, p_status)
  RETURNING id INTO v;
  RETURN v;
END $$;

DELETE FROM public.admin_settings WHERE key = 'instructor_billing';

-- ── 1. The setting ──────────────────────────────────────────────────────────
SELECT pg_temp.check((SELECT NOT enabled AND currency = 'SEK' AND credit_days = 14 FROM public._instructor_billing()),
  '1a missing setting ⇒ off, SEK, 14 days');
INSERT INTO public.admin_settings (key, value) VALUES ('instructor_billing', '{trasig');
SELECT pg_temp.check((SELECT NOT enabled FROM public._instructor_billing()), '1b broken JSON ⇒ off');
UPDATE public.admin_settings SET value = '{"v":1,"enabled":true,"feeCents":-5,"currency":"x","creditDays":900}' WHERE key = 'instructor_billing';
SELECT pg_temp.check((SELECT enabled AND fee_cents = 0 AND currency = 'SEK' AND credit_days = 14 FROM public._instructor_billing()),
  '1c invalid fields ⇒ defaults');
SELECT pg_temp.check((SELECT count(*) FROM public.admin_settings WHERE key = 'instructor_billing') = 1, '1d one row');

-- ── 2. Paying instructors (course_billed_instructors, 20261213100000) ───────
SELECT pg_temp.check(
  pg_temp.as_user('b2000000-0000-4000-8000-000000000001',
    $$INSERT INTO public.course_billed_instructors (course_id, user_id) VALUES ('c2000000-0000-4000-8000-00000000000a', 'b2000000-0000-4000-8000-000000000003')$$)
  LIKE 'fel 23503%', '2a admin cannot let an instructor who is not linked pay');
SELECT pg_temp.check(
  pg_temp.as_user('b2000000-0000-4000-8000-000000000001',
    $$INSERT INTO public.course_billed_instructors (course_id, user_id) VALUES ('c2000000-0000-4000-8000-00000000000a', 'b2000000-0000-4000-8000-000000000002')$$)
  = 'n=1', '2b admin lets a linked instructor pay');
SELECT pg_temp.check(
  pg_temp.as_user('b2000000-0000-4000-8000-000000000002',
    $$DELETE FROM public.course_billed_instructors WHERE course_id = 'c2000000-0000-4000-8000-00000000000a'$$)
  = 'n=0', '2c the instructor cannot remove their payment');
SELECT pg_temp.check(
  pg_temp.as_user('b2000000-0000-4000-8000-000000000003',
    $$INSERT INTO public.course_billed_instructors (course_id, user_id) VALUES ('c2000000-0000-4000-8000-00000000000b', 'b2000000-0000-4000-8000-000000000003')$$)
  LIKE 'fel 42501%', '2c2 the instructor cannot add payers');
SELECT pg_temp.check(
  pg_temp.as_user('b2000000-0000-4000-8000-000000000002',
    $$SELECT 1 FROM public.course_billed_instructors$$)
  = 'n=1', '2c3 the instructor sees their own payer row');
SELECT pg_temp.check(
  pg_temp.as_user('b2000000-0000-4000-8000-000000000002',
    $$INSERT INTO public.courses (id, title, slug, source_course_id, created_by)
      VALUES ('c2000000-0000-4000-8000-0000000000aa', 'Kopia A', 'test-fee-a-kopia', 'c2000000-0000-4000-8000-00000000000a', 'b2000000-0000-4000-8000-000000000002')$$)
  = 'n=1', '2d the instructor duplicates an own course');
SELECT pg_temp.check(
  (SELECT array_agg(user_id) FROM public.course_billed_instructors WHERE course_id = 'c2000000-0000-4000-8000-0000000000aa')
    = ARRAY['b2000000-0000-4000-8000-000000000002'::uuid],
  '2e the copy is paid for by the instructor who copied it');
SELECT pg_temp.check(
  pg_temp.as_user('b2000000-0000-4000-8000-000000000003',
    $$INSERT INTO public.courses (id, title, slug, source_course_id, created_by)
      VALUES ('c2000000-0000-4000-8000-0000000000bb', 'Kopia B', 'test-fee-b-kopia', 'c2000000-0000-4000-8000-00000000000b', 'b2000000-0000-4000-8000-000000000003')$$)
  = 'n=1', '2f instructor B duplicates a course nobody pays for');
SELECT pg_temp.check(
  NOT EXISTS (SELECT 1 FROM public.course_billed_instructors WHERE course_id = 'c2000000-0000-4000-8000-0000000000bb'),
  '2g the copy gets no payer');

-- ── 3. Fee per enrollment ────────────────────────────────────────────────────
UPDATE public.admin_settings SET value = '{"v":1,"enabled":false,"feeCents":1000,"currency":"SEK","creditDays":14}' WHERE key = 'instructor_billing';
SELECT pg_temp.enroll('11', 'a');
SELECT pg_temp.check((SELECT count(*) FROM public.instructor_fees WHERE instructor_id = 'b2000000-0000-4000-8000-000000000002') = 0,
  '3a fee off ⇒ no fee');

UPDATE public.admin_settings SET value = '{"v":1,"enabled":true,"feeCents":1000,"currency":"SEK","creditDays":14}' WHERE key = 'instructor_billing';
SELECT pg_temp.enroll('12', 'a');
SELECT pg_temp.check((SELECT count(*) FROM public.instructor_fees f WHERE f.user_id = 'b2000000-0000-4000-8000-000000000012'
                        AND f.amount_cents = 1000 AND f.currency = 'SEK' AND f.status = 'pending'
                        AND f.instructor_id = 'b2000000-0000-4000-8000-000000000002') = 1,
  '3b new enrollment ⇒ fee 1000 SEK pending');
SELECT pg_temp.enroll('12', 'b');
SELECT pg_temp.check((SELECT count(*) FROM public.instructor_fees WHERE course_id = 'c2000000-0000-4000-8000-00000000000b') = 0,
  '3c course without a billed instructor ⇒ no fee');
SELECT pg_temp.enroll('13', 'a', 'pending');
SELECT pg_temp.check((SELECT count(*) FROM public.instructor_fees WHERE user_id = 'b2000000-0000-4000-8000-000000000013') = 0,
  '3d ongoing card purchase ⇒ no fee yet');
UPDATE public.enrollments SET payment_status = 'paid' WHERE user_id = 'b2000000-0000-4000-8000-000000000013' AND course_id = 'c2000000-0000-4000-8000-00000000000a';
SELECT pg_temp.check((SELECT count(*) FROM public.instructor_fees WHERE user_id = 'b2000000-0000-4000-8000-000000000013') = 1,
  '3e payment ⇒ fee');
UPDATE public.enrollments SET payment_status = 'invoiced' WHERE user_id = 'b2000000-0000-4000-8000-000000000013' AND course_id = 'c2000000-0000-4000-8000-00000000000a';
SELECT pg_temp.check((SELECT count(*) FROM public.instructor_fees WHERE user_id = 'b2000000-0000-4000-8000-000000000013') = 1,
  '3f switch between active statuses ⇒ no new fee');

-- ── 4. Own price ─────────────────────────────────────────────────────────────
SELECT pg_temp.check(
  pg_temp.as_user('b2000000-0000-4000-8000-000000000002', $$SELECT public.set_instructor_fee('b2000000-0000-4000-8000-000000000002', 0)$$)
  LIKE 'fel 42501%', '4a the instructor cannot set their price');
SELECT pg_temp.check(
  pg_temp.as_user('b2000000-0000-4000-8000-000000000002', $$UPDATE public.profiles SET instructor_fee_cents = 0 WHERE id = 'b2000000-0000-4000-8000-000000000002'$$)
  LIKE 'fel 42501%', '4b the instructor cannot write the column directly');
SELECT pg_temp.check(
  pg_temp.as_user('b2000000-0000-4000-8000-000000000001', $$SELECT public.set_instructor_fee('b2000000-0000-4000-8000-000000000002', 500)$$)
  = 'n=1', '4c admin sets an own price');
SELECT pg_temp.enroll('14', 'a');
SELECT pg_temp.check((SELECT amount_cents FROM public.instructor_fees WHERE user_id = 'b2000000-0000-4000-8000-000000000014') = 500,
  '4d the own price is used');
SELECT pg_temp.as_user('b2000000-0000-4000-8000-000000000001', $$SELECT public.set_instructor_fee('b2000000-0000-4000-8000-000000000002', 0)$$);
SELECT pg_temp.enroll('15', 'a');
SELECT pg_temp.check((SELECT count(*) FROM public.instructor_fees WHERE user_id = 'b2000000-0000-4000-8000-000000000015') = 0,
  '4e own price 0 ⇒ no fee');
SELECT pg_temp.as_user('b2000000-0000-4000-8000-000000000001', $$SELECT public.set_instructor_fee('b2000000-0000-4000-8000-000000000002', NULL)$$);

-- ── 5. Kreditering ───────────────────────────────────────────────────────────
SELECT pg_temp.as_user('b2000000-0000-4000-8000-000000000001',
  $$SELECT public.remove_enrollment('c2000000-0000-4000-8000-00000000000a', 'b2000000-0000-4000-8000-000000000012')$$);
SELECT pg_temp.check((SELECT status = 'credited' AND credited_at IS NOT NULL FROM public.instructor_fees WHERE user_id = 'b2000000-0000-4000-8000-000000000012'),
  '5a removed within the credit period ⇒ credited');
SELECT pg_temp.as_user('b2000000-0000-4000-8000-000000000001',
  $$SELECT public.restore_enrollment('c2000000-0000-4000-8000-00000000000a', 'b2000000-0000-4000-8000-000000000012')$$);
SELECT pg_temp.check((SELECT count(*) FILTER (WHERE status = 'pending' AND credited_at IS NULL) = 1 AND count(*) = 1
                        FROM public.instructor_fees WHERE user_id = 'b2000000-0000-4000-8000-000000000012'),
  '5b restored ⇒ the same fee pending again');
UPDATE public.instructor_fees SET created_at = now() - interval '20 days' WHERE user_id = 'b2000000-0000-4000-8000-000000000014';
UPDATE public.enrollments SET payment_status = 'refunded' WHERE user_id = 'b2000000-0000-4000-8000-000000000014' AND course_id = 'c2000000-0000-4000-8000-00000000000a';
SELECT pg_temp.check((SELECT status FROM public.instructor_fees WHERE user_id = 'b2000000-0000-4000-8000-000000000014') = 'pending',
  '5c refunded after the credit period ⇒ the fee remains');
UPDATE public.instructor_fees SET created_at = now() WHERE user_id = 'b2000000-0000-4000-8000-000000000014';

-- ── 6. Read privileges ───────────────────────────────────────────────────────
SELECT pg_temp.check(pg_temp.count_as('b2000000-0000-4000-8000-000000000002', 'SELECT count(*) FROM public.instructor_fees') = 3,
  '6a instructor A sees their three fees');
SELECT pg_temp.check(pg_temp.count_as('b2000000-0000-4000-8000-000000000003', 'SELECT count(*) FROM public.instructor_fees') = 0,
  '6b instructor B sees none');
SELECT pg_temp.check(pg_temp.count_as('b2000000-0000-4000-8000-000000000011', 'SELECT count(*) FROM public.instructor_fees') = 0,
  '6c participant sees none');
SELECT pg_temp.check(pg_temp.count_as('b2000000-0000-4000-8000-000000000001', 'SELECT count(*) FROM public.instructor_fees') >= 3,
  '6d admin sees all');
SELECT pg_temp.check(
  pg_temp.as_user('b2000000-0000-4000-8000-000000000002', $$UPDATE public.instructor_fees SET status = 'paid'$$) LIKE 'fel 42501%',
  '6e the instructor cannot change fees');

-- ── 7. Summering ─────────────────────────────────────────────────────────────
SELECT pg_temp.check(
  pg_temp.as_user('b2000000-0000-4000-8000-000000000002',
    $$SELECT * FROM public.create_instructor_statement('b2000000-0000-4000-8000-000000000002', 'invoice', 25, 'Moms', 'AB', '556677-8899', 'Gatan 1', 'f@a.test')$$)
  LIKE 'fel 42501%', '7a signed-in users cannot create a statement directly');

DO $$
BEGIN
  PERFORM public.create_instructor_statement('b2000000-0000-4000-8000-000000000002', 'invoice', 25, 'Moms', 'AB', '556677-8899', 'Gatan 1', 'f@a.test');
  RAISE EXCEPTION 'FAIL: 7b should deny';
EXCEPTION WHEN others THEN
  IF SQLERRM LIKE 'FAIL:%' THEN RAISE; END IF;
  PERFORM pg_temp.check(SQLERRM = 'Inga avgifter att summera', '7b nothing outside the credit period ⇒ nothing_to_bill');
END $$;

DO $$
BEGIN
  PERFORM public.create_instructor_statement('b2000000-0000-4000-8000-000000000002', 'card', 25, 'Moms');
  RAISE EXCEPTION 'FAIL: 7c should deny';
EXCEPTION WHEN others THEN
  IF SQLERRM LIKE 'FAIL:%' THEN RAISE; END IF;
  PERFORM pg_temp.check(SQLERRM = 'Inga avgifter att summera', '7c card without fees ⇒ nothing_to_bill (card flow: instructor_fee_card.sql)');
END $$;

-- Two fees (1000 + 500) are older than the credit period, one (1000) is new.
UPDATE public.instructor_fees SET created_at = now() - interval '20 days'
 WHERE user_id IN ('b2000000-0000-4000-8000-000000000012', 'b2000000-0000-4000-8000-000000000014');

CREATE TEMP TABLE st1 AS
SELECT * FROM public.create_instructor_statement('b2000000-0000-4000-8000-000000000002', 'invoice', 25, 'Moms', 'Firma AB', '556677-8899', 'Gatan 1', 'f@a.test', ' ');
SELECT pg_temp.check((SELECT fee_count = 2 AND net_amount_cents = 1500 AND tax_amount_cents = 375 AND currency = 'SEK' FROM st1),
  '7d summering exkl. skatt: 1500 + 25 % = 375');
SELECT pg_temp.check((SELECT status = 'invoiced' AND payment_method = 'invoice' AND invoice_reference IS NULL
                        FROM public.instructor_statements WHERE id = (SELECT statement_id FROM st1)),
  '7e the statement is invoiced, an empty reference becomes NULL');
SELECT pg_temp.check((SELECT count(*) FROM public.instructor_fees WHERE statement_id = (SELECT statement_id FROM st1) AND status = 'billed') = 2,
  '7f the fees are billed');
SELECT pg_temp.check((SELECT status FROM public.instructor_fees WHERE user_id = 'b2000000-0000-4000-8000-000000000013') = 'pending',
  '7g a fee within the credit period remains');
UPDATE public.enrollments SET payment_status = 'refunded' WHERE user_id = 'b2000000-0000-4000-8000-000000000012' AND course_id = 'c2000000-0000-4000-8000-00000000000a';
SELECT pg_temp.check((SELECT status FROM public.instructor_fees WHERE user_id = 'b2000000-0000-4000-8000-000000000012') = 'billed',
  '7h a fee in a statement is not credited');

-- ── 8. The invoice view and admin RPCs ───────────────────────────────────────
SELECT pg_temp.check(pg_temp.count_as('b2000000-0000-4000-8000-000000000001',
  $$SELECT count(*) FROM public.invoice_orders WHERE kind = 'instructor_fee' AND fee_count = 2 AND payment_status = 'invoiced'$$) = 1,
  '8a admin sees the statement in the invoice view');
SELECT pg_temp.check(pg_temp.count_as('b2000000-0000-4000-8000-000000000002',
  $$SELECT count(*) FROM public.instructor_statements$$) = 1, '8b instructor A sees their statement');
SELECT pg_temp.check(pg_temp.count_as('b2000000-0000-4000-8000-000000000003',
  $$SELECT count(*) FROM public.invoice_orders WHERE kind = 'instructor_fee'$$) = 0, '8c instructor B sees none');
SELECT pg_temp.check(
  pg_temp.as_user('b2000000-0000-4000-8000-000000000002', format('SELECT public.mark_instructor_statement_paid(%L)', (SELECT statement_id FROM st1)))
  LIKE 'fel 42501%', '8d the instructor cannot mark as paid');
SELECT pg_temp.check(
  pg_temp.as_user('b2000000-0000-4000-8000-000000000001', format('SELECT public.mark_instructor_statement_sent(%L, %L)', (SELECT statement_id FROM st1), 'F-1'))
  = 'n=1', '8e admin markerar fakturerad');
SELECT pg_temp.check(
  pg_temp.as_user('b2000000-0000-4000-8000-000000000001', format('SELECT public.mark_instructor_statement_paid(%L)', (SELECT statement_id FROM st1)))
  = 'n=1', '8f admin markerar betald');
SELECT pg_temp.check((SELECT status = 'paid' AND amount_paid_cents = 1875 AND invoice_number = 'F-1' AND invoice_sent_at IS NOT NULL
                        FROM public.instructor_statements WHERE id = (SELECT statement_id FROM st1)),
  '8g paid with amount 1875');
SELECT pg_temp.check((SELECT count(*) FROM public.instructor_fees WHERE statement_id = (SELECT statement_id FROM st1) AND status = 'paid') = 2,
  '8h the fees are paid');
SELECT pg_temp.check(
  pg_temp.as_user('b2000000-0000-4000-8000-000000000001', format('SELECT public.cancel_instructor_statement(%L)', (SELECT statement_id FROM st1)))
  LIKE 'fel P0002%', '8i a paid statement cannot be cancelled');

-- Prices incl. tax + cancellation.
UPDATE public.admin_settings SET value = '{"v":1,"enabled":true,"feeCents":1000,"currency":"SEK","creditDays":14,"pricesIncludeTax":true}' WHERE key = 'instructor_billing';
UPDATE public.instructor_fees SET created_at = now() - interval '20 days' WHERE user_id = 'b2000000-0000-4000-8000-000000000013';
CREATE TEMP TABLE st2 AS
SELECT * FROM public.create_instructor_statement('b2000000-0000-4000-8000-000000000002', 'invoice', 25, 'Moms', 'Firma AB', '556677-8899', 'Gatan 1', 'f@a.test');
SELECT pg_temp.check((SELECT fee_count = 1 AND net_amount_cents = 800 AND tax_amount_cents = 200 FROM st2),
  '8j summering inkl. skatt: 1000 = 800 + 200');
SELECT pg_temp.check(
  pg_temp.as_user('b2000000-0000-4000-8000-000000000001', format('SELECT public.cancel_instructor_statement(%L)', (SELECT statement_id FROM st2)))
  = 'n=1', '8k admin cancels');
SELECT pg_temp.check((SELECT status = 'pending' AND statement_id IS NULL FROM public.instructor_fees WHERE user_id = 'b2000000-0000-4000-8000-000000000013'),
  '8l makulerad ⇒ avgiften pending igen');
SELECT pg_temp.check((SELECT status = 'cancelled' AND cancelled_at IS NOT NULL FROM public.instructor_statements WHERE id = (SELECT statement_id FROM st2)),
  '8m the statement is cancelled');

-- ── 9. Unlinked ⇒ no billing ─────────────────────────────────────────────────
DELETE FROM public.course_instructors
 WHERE course_id = 'c2000000-0000-4000-8000-00000000000a' AND user_id = 'b2000000-0000-4000-8000-000000000002';
SELECT pg_temp.check(NOT EXISTS (SELECT 1 FROM public.course_billed_instructors WHERE course_id = 'c2000000-0000-4000-8000-00000000000a'),
  '9a instructor unlinked ⇒ the course is not billed');
SELECT pg_temp.enroll('16', 'a');
SELECT pg_temp.check((SELECT count(*) FROM public.instructor_fees WHERE user_id = 'b2000000-0000-4000-8000-000000000016') = 0,
  '9b new enrollment ⇒ no fee');

ROLLBACK;
