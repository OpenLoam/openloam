-- SQL test: instructors settle what they already owe while the module "Instructor fees" is off.
-- Run against a fresh local database (never production): npm run test:db, see supabase/README.md.
-- Everything runs in one transaction that is rolled back. Each check prints "OK ..." (NOTICE) or raises an error.
--
-- People: admin (01), instructor A (02) and B (03), both paying for the course, participants 11–14.

BEGIN;

INSERT INTO auth.users (id, email, instance_id, aud, role)
SELECT ('b5000000-0000-4000-8000-0000000000' || n)::uuid, 'u' || n || '@feeoff.invalid',
       '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated'
  FROM unnest(ARRAY['01','02','03','11','12','13','14']) AS n;
INSERT INTO public.profiles (id, email)
SELECT id, email FROM auth.users WHERE email LIKE '%@feeoff.invalid'
ON CONFLICT (id) DO NOTHING;
UPDATE public.profiles SET is_admin = true WHERE id = 'b5000000-0000-4000-8000-000000000001';
UPDATE public.profiles SET is_instructor = true
 WHERE id IN ('b5000000-0000-4000-8000-000000000002', 'b5000000-0000-4000-8000-000000000003');

INSERT INTO public.courses (id, title, slug, is_published, is_free)
VALUES ('c5000000-0000-4000-8000-00000000000a', 'Fee off', 'test-fee-off', true, true);
INSERT INTO public.cohorts (id, course_id, name, start_date, is_default)
VALUES ('f5000000-0000-4000-8000-00000000000a', 'c5000000-0000-4000-8000-00000000000a', 'Cohort', current_date, true);
INSERT INTO public.course_instructors (course_id, user_id) VALUES
  ('c5000000-0000-4000-8000-00000000000a', 'b5000000-0000-4000-8000-000000000002'),
  ('c5000000-0000-4000-8000-00000000000a', 'b5000000-0000-4000-8000-000000000003');
INSERT INTO public.course_billed_instructors (course_id, user_id)
SELECT course_id, user_id FROM public.course_instructors WHERE course_id = 'c5000000-0000-4000-8000-00000000000a';

CREATE FUNCTION pg_temp.check(p_ok boolean, p_label text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  IF p_ok IS NOT TRUE THEN RAISE EXCEPTION 'FAILED: %', p_label; END IF;
  RAISE NOTICE 'OK %', p_label;
END $$;

-- What the Fees tab counts as unsettled (src/hooks/useUnsettledFees.ts), with the caller's own RLS.
-- p_filter = false leaves out the filter on instructor_id: only RLS limits the rows.
CREATE FUNCTION pg_temp.unsettled(p_uid text, p_filter boolean DEFAULT true) RETURNS bigint
LANGUAGE plpgsql AS $$
DECLARE
  v_uid uuid := ('b5000000-0000-4000-8000-0000000000' || p_uid)::uuid;
  n bigint;
BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_uid, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  SELECT (SELECT count(*) FROM public.instructor_fees
           WHERE status IN ('pending', 'billed') AND (status = 'billed' OR instructor_id IS NOT NULL)
             AND (NOT p_filter OR instructor_id = v_uid))
       + (SELECT count(*) FROM public.instructor_statements
           WHERE status IN ('open', 'invoiced') AND (NOT p_filter OR instructor_id = v_uid))
    INTO n;
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', '', true);
  RETURN n;
END $$;
GRANT ALL ON FUNCTION pg_temp.unsettled(text, boolean) TO PUBLIC;

CREATE FUNCTION pg_temp.as_admin(p_sql text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('sub', 'b5000000-0000-4000-8000-000000000001', 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  EXECUTE p_sql;
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', '', true);
END $$;
GRANT ALL ON FUNCTION pg_temp.as_admin(text) TO PUBLIC;

CREATE FUNCTION pg_temp.enroll(p_user text) RETURNS void
LANGUAGE sql AS $$
  INSERT INTO public.enrollments (user_id, course_id, cohort_id, payment_status)
  VALUES (('b5000000-0000-4000-8000-0000000000' || p_user)::uuid,
          'c5000000-0000-4000-8000-00000000000a', 'f5000000-0000-4000-8000-00000000000a', 'free');
$$;

-- The hint of a refused statement (empty string if it succeeded).
CREATE FUNCTION pg_temp.statement_hint(p_uid text, p_method text) RETURNS text
LANGUAGE plpgsql AS $$
DECLARE v_hint text;
BEGIN
  PERFORM public.create_instructor_statement(('b5000000-0000-4000-8000-0000000000' || p_uid)::uuid, p_method, 25, 'VAT', 'Co', '1', 'Street', 'f@a.invalid');
  RETURN '';
EXCEPTION WHEN OTHERS THEN
  GET STACKED DIAGNOSTICS v_hint = PG_EXCEPTION_HINT;
  RETURN v_hint;
END $$;

-- ── Before: the module is on, two enrolments, and A starts a card payment ────
DELETE FROM public.admin_settings WHERE key = 'instructor_billing';
INSERT INTO public.admin_settings (key, value)
VALUES ('instructor_billing', '{"v":1,"enabled":true,"feeCents":1000,"currency":"SEK","creditDays":14}');
SELECT pg_temp.check(pg_temp.unsettled('02') = 0, '0a nothing owed ⇒ nothing unsettled');
SELECT pg_temp.enroll('11');
UPDATE public.instructor_fees SET created_at = now() - interval '20 days' WHERE course_id = 'c5000000-0000-4000-8000-00000000000a';
SELECT pg_temp.enroll('12');
CREATE TEMP TABLE before_off AS
SELECT * FROM public.create_instructor_statement('b5000000-0000-4000-8000-000000000002', 'card', 25, 'VAT');
SELECT public.attach_instructor_statement_checkout((SELECT statement_id FROM before_off), 'cs_off_1', now() + interval '31 minutes');

-- ── 1. Off: no new fees, crediting goes on ───────────────────────────────────
SELECT pg_temp.as_admin($$UPDATE public.admin_settings
  SET value = '{"v":1,"enabled":false,"feeCents":1000,"currency":"SEK","creditDays":14}' WHERE key = 'instructor_billing'$$);
SELECT pg_temp.check((SELECT NOT enabled FROM public._instructor_billing()), '1a the module is off');
SELECT pg_temp.enroll('13');
SELECT pg_temp.check((SELECT count(*) FROM public.instructor_fees WHERE user_id = 'b5000000-0000-4000-8000-000000000013') = 0,
  '1b a new enrolment gives no fee');
DELETE FROM public.course_billed_instructors WHERE user_id = 'b5000000-0000-4000-8000-000000000003';
INSERT INTO public.course_billed_instructors (course_id, user_id)
VALUES ('c5000000-0000-4000-8000-00000000000a', 'b5000000-0000-4000-8000-000000000003');
SELECT pg_temp.check((SELECT count(*) FROM public.instructor_fees WHERE user_id = 'b5000000-0000-4000-8000-000000000013') = 0,
  '1c a payer added again gives no fees afterwards either');

-- ── 2. A card payment that was under way when the module was turned off ──────
SELECT pg_temp.check(pg_temp.unsettled('02') = 3, '2a A: open statement + billed fee + fee in the credit period');
SELECT pg_temp.check(
  public.complete_instructor_statement_payment((SELECT statement_id FROM before_off), 'cs_off_1', 1250, 'SEK', 'pi_off_1') = 'paid',
  '2b the webhook records the payment');
SELECT pg_temp.check(pg_temp.unsettled('02') = 1, '2c the fee in the credit period remains');
SELECT pg_temp.check(pg_temp.statement_hint('02', 'card') = 'nothing_to_bill', '2d it cannot be billed yet');

-- ── 3. A new card statement while off: expired, then paid ────────────────────
UPDATE public.instructor_fees SET created_at = now() - interval '20 days'
 WHERE instructor_id = 'b5000000-0000-4000-8000-000000000002' AND status = 'pending';
CREATE TEMP TABLE card1 AS
SELECT * FROM public.create_instructor_statement('b5000000-0000-4000-8000-000000000002', 'card', 25, 'VAT');
SELECT pg_temp.check((SELECT fee_count = 1 AND net_amount_cents = 1000 AND tax_amount_cents = 250 FROM card1),
  '3a a card statement can be created');
SELECT public.attach_instructor_statement_checkout((SELECT statement_id FROM card1), 'cs_off_2', now() + interval '31 minutes');
SELECT pg_temp.check(public.release_instructor_statement((SELECT statement_id FROM card1), 'cs_off_2'), '3b an expired session releases it');
SELECT pg_temp.check(pg_temp.unsettled('02') = 1, '3c the cancelled statement does not count, its fee does');
CREATE TEMP TABLE card2 AS
SELECT * FROM public.create_instructor_statement('b5000000-0000-4000-8000-000000000002', 'card', 25, 'VAT');
SELECT public.attach_instructor_statement_checkout((SELECT statement_id FROM card2), 'cs_off_3', now() + interval '31 minutes');
SELECT pg_temp.check(
  public.complete_instructor_statement_payment((SELECT statement_id FROM card2), 'cs_off_3', 1250, 'SEK', 'pi_off_3') = 'paid',
  '3d a new card payment is recorded');
SELECT pg_temp.check(pg_temp.unsettled('02') = 0, '3e A has settled everything');

-- ── 4. Invoice while off: cancelled by the admin, then paid ──────────────────
SELECT pg_temp.check(pg_temp.unsettled('03') = 2 AND pg_temp.unsettled('03', false) = 2, '4a B still owes two fees');
SELECT pg_temp.check(pg_temp.unsettled('02', false) = 0, '4b A never sees B''s rows, also without a filter');
SELECT pg_temp.check(pg_temp.unsettled('01', false) = 2, '4c the admin sees them');
SELECT pg_temp.check(pg_temp.statement_hint('03', 'invoice') = '', '4d an invoice statement can be created');
SELECT pg_temp.check(pg_temp.unsettled('03') = 3, '4e unpaid statement, its fee and the fee in the credit period');
SELECT pg_temp.as_admin($$SELECT public.cancel_instructor_statement(id) FROM public.instructor_statements
  WHERE instructor_id = 'b5000000-0000-4000-8000-000000000003' AND status = 'invoiced'$$);
SELECT pg_temp.check(pg_temp.unsettled('03') = 2, '4f cancelled ⇒ the fees are owed again');
-- The participant in the credit period leaves: credited as usual.
UPDATE public.enrollments SET payment_status = 'refunded' WHERE user_id = 'b5000000-0000-4000-8000-000000000012';
SELECT pg_temp.check(pg_temp.unsettled('03') = 1, '4g a fee in the credit period is credited');
SELECT pg_temp.check(pg_temp.statement_hint('03', 'invoice') = '', '4h a new invoice statement');
SELECT pg_temp.as_admin($$SELECT public.mark_instructor_statement_paid(id) FROM public.instructor_statements
  WHERE instructor_id = 'b5000000-0000-4000-8000-000000000003' AND status = 'invoiced'$$);
SELECT pg_temp.check(pg_temp.unsettled('03') = 0 AND pg_temp.unsettled('01', false) = 0, '4i marked paid ⇒ everything is settled');

ROLLBACK;
