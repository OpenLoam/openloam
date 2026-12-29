-- SQL test for card payment of instructor fees (migration 20261212130000).
-- Run locally against `supabase start` (never against production):
--   docker exec -i supabase_db_<project_id> psql -U postgres -v ON_ERROR_STOP=1 -X < supabase/tests/instructor_fee_card.sql
-- Everything runs in one transaction that is rolled back. Each check prints "OK ..." (NOTICE) or raises an error.
--
-- People: admin, instructor A (course A, billed), participants 1–4.

BEGIN;

INSERT INTO auth.users (id, email, instance_id, aud, role)
SELECT ('b3000000-0000-4000-8000-0000000000' || n)::uuid, 'u' || n || '@feecard.invalid',
       '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated'
  FROM unnest(ARRAY['01','02','11','12','13','14']) AS n;

INSERT INTO public.profiles (id, email)
SELECT id, email FROM auth.users WHERE email LIKE '%@feecard.invalid'
ON CONFLICT (id) DO NOTHING;

UPDATE public.profiles SET is_admin = true      WHERE id = 'b3000000-0000-4000-8000-000000000001';
UPDATE public.profiles SET is_instructor = true WHERE id = 'b3000000-0000-4000-8000-000000000002';

INSERT INTO public.courses (id, title, slug, is_published, is_free) VALUES
  ('c3000000-0000-4000-8000-00000000000a', 'Card fee A', 'test-feecard-a', true, true);
INSERT INTO public.cohorts (id, course_id, name, start_date, is_default) VALUES
  ('f3000000-0000-4000-8000-00000000000a', 'c3000000-0000-4000-8000-00000000000a', 'Cohort A', current_date, true);
INSERT INTO public.course_instructors (course_id, user_id) VALUES
  ('c3000000-0000-4000-8000-00000000000a', 'b3000000-0000-4000-8000-000000000002');
INSERT INTO public.course_billed_instructors (course_id, user_id) VALUES
  ('c3000000-0000-4000-8000-00000000000a', 'b3000000-0000-4000-8000-000000000002');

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
    PERFORM set_config('request.jwt.claims', '', true);
    RETURN 'n=' || n;
  EXCEPTION WHEN OTHERS THEN
    RESET ROLE;
    PERFORM set_config('request.jwt.claims', '', true);
    RETURN 'error ' || SQLSTATE || ': ' || SQLERRM;
  END;
END $$;
GRANT ALL ON FUNCTION pg_temp.as_user(uuid, text) TO PUBLIC;

CREATE FUNCTION pg_temp.check(p_ok boolean, p_label text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  IF p_ok IS NOT TRUE THEN RAISE EXCEPTION 'FAILED: %', p_label; END IF;
  RAISE NOTICE 'OK %', p_label;
END $$;

-- The error message of a call (empty string if it succeeded).
CREATE FUNCTION pg_temp.error_of(p_sql text) RETURNS text
LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE p_sql;
  RETURN '';
EXCEPTION WHEN OTHERS THEN
  RETURN SQLERRM;
END $$;

CREATE FUNCTION pg_temp.enroll(p_user text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO public.enrollments (user_id, course_id, cohort_id, payment_status)
  VALUES (('b3000000-0000-4000-8000-0000000000' || p_user)::uuid,
          'c3000000-0000-4000-8000-00000000000a', 'f3000000-0000-4000-8000-00000000000a', 'free');
END $$;

DELETE FROM public.admin_settings WHERE key = 'instructor_billing';
INSERT INTO public.admin_settings (key, value)
VALUES ('instructor_billing', '{"v":1,"enabled":true,"feeCents":1000,"currency":"SEK","creditDays":14}');

SELECT pg_temp.enroll('11');
SELECT pg_temp.enroll('12');
UPDATE public.instructor_fees SET created_at = now() - interval '20 days'
 WHERE instructor_id = 'b3000000-0000-4000-8000-000000000002';

-- ── 1. Create card statement ──────────────────────────────────────────────────
SELECT pg_temp.check(
  pg_temp.as_user('b3000000-0000-4000-8000-000000000002',
    $$SELECT * FROM public.create_instructor_statement('b3000000-0000-4000-8000-000000000002', 'card', 25, 'Moms')$$)
  LIKE 'error 42501%', '1a signed-in users cannot create a statement directly');

CREATE TEMP TABLE c1 AS
SELECT * FROM public.create_instructor_statement('b3000000-0000-4000-8000-000000000002', 'card', 25, 'Moms');
SELECT pg_temp.check((SELECT fee_count = 2 AND net_amount_cents = 2000 AND tax_amount_cents = 500 FROM c1),
  '1b card statement 2000 + 25 % = 500');
SELECT pg_temp.check((SELECT status = 'open' AND payment_method = 'card' AND invoice_company_name IS NULL
                        FROM public.instructor_statements WHERE id = (SELECT statement_id FROM c1)),
  '1c status open, no invoice details');
SELECT pg_temp.check((SELECT count(*) FROM public.instructor_fees WHERE statement_id = (SELECT statement_id FROM c1) AND status = 'billed') = 2,
  '1d fees are billed');
SELECT pg_temp.check(
  pg_temp.error_of($$SELECT public.create_instructor_statement('b3000000-0000-4000-8000-000000000002', 'card', 25, 'Moms')$$)
  = 'A card payment is already in progress', '1e new card statement while one is live ⇒ checkout_in_progress');
SELECT pg_temp.check(
  pg_temp.error_of($$SELECT public.create_instructor_statement('b3000000-0000-4000-8000-000000000002', 'invoice', 25, 'Moms', 'AB', '1', 'G', 'f@a.test')$$)
  = 'A card payment is already in progress', '1f invoice while the card session is live ⇒ checkout_in_progress');
SELECT pg_temp.check(
  pg_temp.error_of($$SELECT public.create_instructor_statement('b3000000-0000-4000-8000-000000000002', 'swish', 25, 'Moms')$$)
  = 'Betalsättet stöds inte', '1g unknown payment method is refused');
SELECT pg_temp.check(
  pg_temp.error_of(format($$UPDATE public.instructor_statements SET status = 'invoiced' WHERE id = %L$$, (SELECT statement_id FROM c1)))
  LIKE '%instructor_statements_status_method%', '1h card statement cannot become invoiced');

-- ── 2. Attach session ───────────────────────────────────────────────────────
SELECT public.attach_instructor_statement_checkout((SELECT statement_id FROM c1), 'cs_test_1', now() + interval '31 minutes', 'acct_123');
SELECT pg_temp.check((SELECT stripe_session_id = 'cs_test_1' AND stripe_account_id = 'acct_123' AND checkout_expires_at > now()
                        FROM public.instructor_statements WHERE id = (SELECT statement_id FROM c1)),
  '2a session stored');
SELECT pg_temp.check(
  pg_temp.error_of(format($$SELECT public.attach_instructor_statement_checkout(%L, 'cs_test_x', now(), NULL)$$, (SELECT statement_id FROM c1)))
  = 'The statement is not open', '2b session cannot be replaced');
SELECT pg_temp.check(
  pg_temp.as_user('b3000000-0000-4000-8000-000000000002',
    format($$SELECT public.complete_instructor_statement_payment(%L, 'cs_test_1', 2500, 'sek')$$, (SELECT statement_id FROM c1)))
  LIKE 'error 42501%', '2c signed-in users cannot pay directly');
SELECT pg_temp.check(
  pg_temp.as_user('b3000000-0000-4000-8000-000000000002',
    format($$SELECT public.release_instructor_statement(%L)$$, (SELECT statement_id FROM c1)))
  LIKE 'error 42501%', '2d signed-in users cannot release directly');
SELECT pg_temp.check(
  pg_temp.as_user('b3000000-0000-4000-8000-000000000001',
    format($$SELECT public.cancel_instructor_statement(%L)$$, (SELECT statement_id FROM c1)))
  LIKE 'error P0002%', '2e admin cannot cancel an open card statement');

-- ── 3. Payment ────────────────────────────────────────────────────────────
SELECT pg_temp.check(
  public.complete_instructor_statement_payment((SELECT statement_id FROM c1), 'cs_test_annan', 2500, 'sek') = 'not_found',
  '3a other session ⇒ not_found');
SELECT pg_temp.check(
  public.release_instructor_statement((SELECT statement_id FROM c1), 'cs_test_annan') = false,
  '3b release with other session ⇒ nothing happens');
SELECT pg_temp.check(
  public.complete_instructor_statement_payment((SELECT statement_id FROM c1), 'cs_test_1', 2500, 'sek', 'pi_1') = 'paid',
  '3c paid');
SELECT pg_temp.check((SELECT status = 'paid' AND amount_paid_cents = 2500 AND paid_at IS NOT NULL AND stripe_payment_intent_id = 'pi_1'
                        FROM public.instructor_statements WHERE id = (SELECT statement_id FROM c1)),
  '3d statement paid with amount');
SELECT pg_temp.check((SELECT count(*) FROM public.instructor_fees WHERE statement_id = (SELECT statement_id FROM c1) AND status = 'paid') = 2,
  '3e fees are paid');
SELECT pg_temp.check(
  public.complete_instructor_statement_payment((SELECT statement_id FROM c1), 'cs_test_1', 2500, 'sek', 'pi_1') = 'already_paid',
  '3f same event again ⇒ already_paid');
SELECT pg_temp.check(
  public.release_instructor_statement((SELECT statement_id FROM c1), 'cs_test_1') = false,
  '3g expired event after payment ⇒ nothing released');
SELECT pg_temp.check((SELECT status FROM public.instructor_statements WHERE id = (SELECT statement_id FROM c1)) = 'paid',
  '3h still paid');

-- ── 4. Expired session releases the fees ──────────────────────────────────
SELECT pg_temp.enroll('13');
UPDATE public.instructor_fees SET created_at = now() - interval '20 days'
 WHERE user_id = 'b3000000-0000-4000-8000-000000000013';
CREATE TEMP TABLE c2 AS
SELECT * FROM public.create_instructor_statement('b3000000-0000-4000-8000-000000000002', 'card', 25, 'Moms');
SELECT public.attach_instructor_statement_checkout((SELECT statement_id FROM c2), 'cs_test_2', now() + interval '31 minutes', NULL);
SELECT pg_temp.check(public.release_instructor_statement((SELECT statement_id FROM c2), 'cs_test_2') = true,
  '4a expired session ⇒ released');
SELECT pg_temp.check((SELECT status = 'cancelled' AND cancelled_at IS NOT NULL FROM public.instructor_statements WHERE id = (SELECT statement_id FROM c2)),
  '4b statement cancelled');
SELECT pg_temp.check((SELECT status = 'pending' AND statement_id IS NULL FROM public.instructor_fees WHERE user_id = 'b3000000-0000-4000-8000-000000000013'),
  '4c fee pending again');
SELECT pg_temp.check(
  public.complete_instructor_statement_payment((SELECT statement_id FROM c2), 'cs_test_2', 1250, 'sek') = 'not_open',
  '4d late payment on released statement ⇒ not_open, nothing changes');
SELECT pg_temp.check((SELECT status FROM public.instructor_fees WHERE user_id = 'b3000000-0000-4000-8000-000000000013') = 'pending',
  '4e fee still pending');

-- ── 5. Abandoned statement is released by the next request ──────────────────────────
CREATE TEMP TABLE c3 AS
SELECT * FROM public.create_instructor_statement('b3000000-0000-4000-8000-000000000002', 'card', 25, 'Moms');
SELECT public.attach_instructor_statement_checkout((SELECT statement_id FROM c3), 'cs_test_3', now() - interval '2 hours', NULL);
CREATE TEMP TABLE c4 AS
SELECT * FROM public.create_instructor_statement('b3000000-0000-4000-8000-000000000002', 'invoice', 25, 'Moms', 'AB', '556677-8899', 'Gatan 1', 'f@a.test');
SELECT pg_temp.check((SELECT status FROM public.instructor_statements WHERE id = (SELECT statement_id FROM c3)) = 'cancelled',
  '5a abandoned card statement released');
SELECT pg_temp.check((SELECT fee_count = 1 FROM c4)
  AND (SELECT statement_id FROM public.instructor_fees WHERE user_id = 'b3000000-0000-4000-8000-000000000013') = (SELECT statement_id FROM c4),
  '5b fee is included in the invoice');

-- ── 6. View and read access ───────────────────────────────────────────────
SELECT pg_temp.check((SELECT count(*) FROM public.invoice_orders WHERE kind = 'instructor_fee' AND user_id = 'b3000000-0000-4000-8000-000000000002') = 1,
  '6a only the invoice shows in the invoice view');
SELECT pg_temp.check(
  pg_temp.as_user('b3000000-0000-4000-8000-000000000002',
    $$UPDATE public.instructor_statements SET status = 'paid'$$) LIKE 'error 42501%',
  '6b instructor cannot change statements');

-- Amount mismatch: paid anyway (the money is in), warning in the log.
SELECT pg_temp.enroll('14');
UPDATE public.instructor_fees SET created_at = now() - interval '20 days'
 WHERE user_id = 'b3000000-0000-4000-8000-000000000014';
CREATE TEMP TABLE c5 AS
SELECT * FROM public.create_instructor_statement('b3000000-0000-4000-8000-000000000002', 'card', 0, NULL);
SELECT public.attach_instructor_statement_checkout((SELECT statement_id FROM c5), 'cs_test_5', now() + interval '31 minutes', NULL);
SELECT pg_temp.check(
  public.complete_instructor_statement_payment((SELECT statement_id FROM c5), 'cs_test_5', 999, 'sek') = 'paid',
  '6c mismatching amount ⇒ paid anyway');
SELECT pg_temp.check((SELECT amount_paid_cents = 999 FROM public.instructor_statements WHERE id = (SELECT statement_id FROM c5)),
  '6d the paid amount is stored');

ROLLBACK;
