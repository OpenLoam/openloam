-- SQL test for migration 20261226130000: a new order never overwrites a cancelled invoice.
-- Runs locally with `npm run test:db` (supabase/README.md), never against production.
-- Everything happens in a transaction that is rolled back. Each check prints "OK ..." or raises.

BEGIN;

-- 1 = admin, 2 = the course's instructor, 3-6 = buyers
INSERT INTO auth.users (id, email, instance_id, aud, role)
SELECT ('a0000000-0000-4000-8000-00000000000' || n)::uuid, 'person' || n || '@test.invalid',
       '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated'
FROM generate_series(1, 6) n;
INSERT INTO public.profiles (id, email)
SELECT id, email FROM auth.users WHERE email LIKE 'person%@test.invalid' ON CONFLICT (id) DO NOTHING;
UPDATE public.profiles SET is_admin = true      WHERE id = 'a0000000-0000-4000-8000-000000000001';
UPDATE public.profiles SET is_instructor = true WHERE id = 'a0000000-0000-4000-8000-000000000002';

INSERT INTO public.courses (id, title, slug, is_published, is_free)
VALUES ('c0000000-0000-4000-8000-00000000000a', 'Course A', 'test-cancelled-a', true, false);
INSERT INTO public.cohorts (id, course_id, name, start_date, is_default, max_participants)
VALUES ('f0000000-0000-4000-8000-00000000000a', 'c0000000-0000-4000-8000-00000000000a', 'A', current_date, true, 20);
INSERT INTO public.course_instructors (course_id, user_id)
VALUES ('c0000000-0000-4000-8000-00000000000a', 'a0000000-0000-4000-8000-000000000002');
INSERT INTO public.services (id, title, slug, is_published)
VALUES ('50000000-0000-4000-8000-00000000000a', 'Service A', 'test-cancelled-a', true);
INSERT INTO public.coupons (id, code, discount_type, discount_value, uses_count) VALUES
  ('b0000000-0000-4000-8000-000000000001', 'FIRST', 'percent', 10, 5),
  ('b0000000-0000-4000-8000-000000000002', 'SECOND', 'percent', 10, 5);

-- course_order(person, round): an order through the real RPC. The company's name, the amount and the
-- coupon tell the rounds apart. The coupon's id is saved afterwards, as create-invoice-order does.
CREATE FUNCTION pg_temp.course_order(p_n int, p_round int, p_type text DEFAULT 'course', p_currency text DEFAULT 'EUR') RETURNS uuid
LANGUAGE plpgsql AS $$
DECLARE v uuid;
BEGIN
  v := public.create_course_invoice_order(
    ('a0000000-0000-4000-8000-00000000000' || p_n)::uuid, 'c0000000-0000-4000-8000-00000000000a',
    'f0000000-0000-4000-8000-00000000000a', p_type, p_currency,
    'Company ' || p_n || ' round ' || p_round, '556000-000' || p_n, 'Street ' || p_n, 'person' || p_n || '@test.invalid',
    'Person ' || p_n, 'SE', p_round * 10000, 25, p_round * 2500, 'Moms',
    CASE p_round WHEN 1 THEN 'FIRST' WHEN 2 THEN 'SECOND' END, 100);
  UPDATE public.enrollment_invoices SET coupon_id = ('b0000000-0000-4000-8000-00000000000' || p_round)::uuid
   WHERE enrollment_id = v AND cancelled_at IS NULL AND p_round < 3;
  RETURN v;
END $$;
CREATE FUNCTION pg_temp.service_order(p_n int, p_round int) RETURNS uuid LANGUAGE sql AS $$
  SELECT public.create_service_invoice_order(('a0000000-0000-4000-8000-00000000000' || p_n)::uuid,
    '50000000-0000-4000-8000-00000000000a', 'EUR', 'Company ' || p_n || ' round ' || p_round, '556000-000' || p_n,
    'Street', 'person' || p_n || '@test.invalid', NULL, 'SE', p_round * 10000, 25, p_round * 2500, 'Moms', NULL, 0) $$;
-- The row the admin sees for an order, by its company name.
CREATE FUNCTION pg_temp.inv(p_n int, p_round int, p_kind text DEFAULT 'course') RETURNS public.invoice_orders LANGUAGE sql AS $$
  SELECT * FROM public.invoice_orders WHERE kind = p_kind AND invoice_company_name = 'Company ' || p_n || ' round ' || p_round $$;

-- as_user(person, sql): runs as a signed-in user; returns 'n=<rows>' or the error code.
CREATE FUNCTION pg_temp.as_user(p_n int, p_sql text) RETURNS text
LANGUAGE plpgsql AS $$
DECLARE n int;
BEGIN
  PERFORM set_config('request.jwt.claims',
    json_build_object('sub', 'a0000000-0000-4000-8000-00000000000' || p_n, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  BEGIN
    EXECUTE p_sql;
    GET DIAGNOSTICS n = ROW_COUNT;
    RESET ROLE;
    RETURN 'n=' || n;
  EXCEPTION WHEN OTHERS THEN
    RESET ROLE;
    RETURN SQLSTATE;
  END;
END $$;
-- The admin's buttons, with the id from the list.
CREATE FUNCTION pg_temp.sent(p_id uuid, p_number text) RETURNS text LANGUAGE sql AS $$
  SELECT pg_temp.as_user(1, format('SELECT public.mark_course_invoice_sent(%L, %L, %L)', p_id, p_number, '2026-12-01')) $$;
CREATE FUNCTION pg_temp.paid(p_id uuid) RETURNS text LANGUAGE sql AS $$
  SELECT pg_temp.as_user(1, format('SELECT public.mark_course_invoice_paid(%L)', p_id)) $$;
CREATE FUNCTION pg_temp.cancel(p_id uuid) RETURNS text LANGUAGE sql AS $$
  SELECT pg_temp.as_user(1, format('SELECT public.cancel_course_invoice(%L)', p_id)) $$;

-- ── 1. Services: each order is a row of its own (it always was) ──────────────
DO $$
DECLARE a public.invoice_orders; b public.invoice_orders;
BEGIN
  PERFORM pg_temp.service_order(3, 1);
  a := pg_temp.inv(3, 1, 'service');
  IF pg_temp.as_user(1, format('SELECT public.mark_service_invoice_sent(%L, %L, %L)', a.id, 'S-1', '2026-12-01')) <> 'n=1'
     OR pg_temp.as_user(1, format('SELECT public.cancel_service_invoice(%L)', a.id)) <> 'n=1'
  THEN RAISE EXCEPTION 'FAIL: service: sent and cancelled'; END IF;
  a := pg_temp.inv(3, 1, 'service');
  PERFORM pg_temp.service_order(3, 2);
  b := pg_temp.inv(3, 2, 'service');
  IF b.payment_status IS DISTINCT FROM 'invoiced' OR b.invoice_number IS NOT NULL OR b.id = a.id
     OR pg_temp.as_user(1, format('SELECT public.mark_service_invoice_paid(%L)', a.id)) <> 'P0002'
     OR pg_temp.as_user(1, format('SELECT public.mark_service_invoice_paid(%L)', b.id)) <> 'n=1'
     OR to_jsonb(pg_temp.inv(3, 1, 'service')) IS DISTINCT FROM to_jsonb(a)
     OR a.payment_status <> 'cancelled' OR a.invoice_number <> 'S-1' OR a.net_amount_cents <> 10000
  THEN RAISE EXCEPTION 'FAIL: service: the cancelled invoice changed: %', pg_temp.inv(3, 1, 'service'); END IF;
  RAISE NOTICE 'OK services: the cancelled invoice is kept unchanged';
END $$;

-- ── 2. Courses: sent, cancelled, ordered again ───────────────────────────────
CREATE TEMP TABLE t_first ON COMMIT DROP AS SELECT * FROM public.invoice_orders LIMIT 0;
DO $$
DECLARE a public.invoice_orders; b public.invoice_orders;
BEGIN
  PERFORM pg_temp.course_order(3, 1);
  IF pg_temp.sent((pg_temp.inv(3, 1)).id, 'C-1') <> 'n=1' OR pg_temp.cancel((pg_temp.inv(3, 1)).id) <> 'n=1'
  THEN RAISE EXCEPTION 'FAIL: course: sent and cancelled'; END IF;
  a := pg_temp.inv(3, 1);
  IF a.payment_status <> 'cancelled' OR a.invoice_number <> 'C-1' OR a.currency_paid <> 'EUR' OR a.item_title <> 'Course A'
     OR a.course_id IS NULL OR a.user_id <> 'a0000000-0000-4000-8000-000000000003' OR a.invoice_email <> 'person3@test.invalid'
  THEN RAISE EXCEPTION 'FAIL: course: cancelled invoice: %', a; END IF;
  INSERT INTO t_first SELECT a.*;

  PERFORM pg_temp.course_order(3, 2, 'bundle', 'SEK');
  IF to_jsonb(pg_temp.inv(3, 1)) IS DISTINCT FROM to_jsonb(a)
  THEN RAISE EXCEPTION 'FAIL: course: the cancelled invoice C-1 is lost or changed: %', pg_temp.inv(3, 1); END IF;
  RAISE NOTICE 'OK courses: the cancelled invoice is kept with number, dates, amounts, currency and purchase type';

  b := pg_temp.inv(3, 2);
  IF b.payment_status <> 'invoiced' OR b.invoice_number IS NOT NULL OR b.invoice_sent_at IS NOT NULL OR b.net_amount_cents <> 20000
     OR b.currency_paid <> 'SEK' OR b.purchase_type <> 'bundle' OR b.id = a.id
  THEN RAISE EXCEPTION 'FAIL: course: the new invoice: %', b; END IF;
  RAISE NOTICE 'OK courses: the new order is an invoice of its own, with its own id';

  IF (SELECT count(*) FROM public.enrollments WHERE user_id = a.user_id) <> 1
     OR public._cohort_seats_taken('f0000000-0000-4000-8000-00000000000a', NULL) <> 1
  THEN RAISE EXCEPTION 'FAIL: one enrolment and one seat'; END IF;
  RAISE NOTICE 'OK still one enrolment and one seat';
END $$;

-- ── 3. The admin's buttons act on the right invoice ──────────────────────────
DO $$
DECLARE a uuid := (pg_temp.inv(3, 1)).id; b uuid := (pg_temp.inv(3, 2)).id; r public.invoice_orders;
BEGIN
  -- For example from a list that was opened before the first invoice was cancelled.
  IF pg_temp.sent(a, 'X') <> 'P0002' OR pg_temp.paid(a) <> 'P0002' OR pg_temp.cancel(a) <> 'P0002'
     OR (pg_temp.inv(3, 2)).payment_status <> 'invoiced'
  THEN RAISE EXCEPTION 'FAIL: the cancelled invoice could be handled'; END IF;
  RAISE NOTICE 'OK the cancelled invoice can no longer be handled, and the new one is not touched instead';

  IF pg_temp.sent(b, 'C-2') <> 'n=1' OR (pg_temp.inv(3, 2)).invoice_number <> 'C-2' THEN RAISE EXCEPTION 'FAIL: sent'; END IF;
  IF pg_temp.cancel(b) <> 'n=1' THEN RAISE EXCEPTION 'FAIL: cancel the second'; END IF;
  IF (pg_temp.inv(3, 2)).payment_status <> 'cancelled'
     OR (SELECT payment_status FROM public.enrollments WHERE user_id = 'a0000000-0000-4000-8000-000000000003') <> 'cancelled'
  THEN RAISE EXCEPTION 'FAIL: status after the second cancellation'; END IF;
  IF (SELECT array_agg(uses_count ORDER BY code) FROM public.coupons WHERE code IN ('FIRST', 'SECOND')) <> ARRAY[4, 4]
  THEN RAISE EXCEPTION 'FAIL: coupons'; END IF;
  RAISE NOTICE 'OK cancelled twice: each invoice released its own coupon, once';

  PERFORM pg_temp.course_order(3, 3);
  IF pg_temp.sent((pg_temp.inv(3, 3)).id, 'C-3') <> 'n=1' OR pg_temp.paid((pg_temp.inv(3, 3)).id) <> 'n=1'
  THEN RAISE EXCEPTION 'FAIL: pay the third'; END IF;
  r := pg_temp.inv(3, 3);
  IF r.payment_status <> 'paid' OR r.amount_paid_cents <> 37500 OR r.paid_at IS NULL OR r.invoice_number <> 'C-3'
     OR (SELECT payment_status || '/' || amount_paid_cents FROM public.enrollments WHERE id = (SELECT enrollment_id FROM public.enrollment_invoices WHERE invoice_company_name = 'Company 3 round 3')) <> 'paid/37500'
  THEN RAISE EXCEPTION 'FAIL: the third is paid: %', r; END IF;
  IF to_jsonb(pg_temp.inv(3, 1)) IS DISTINCT FROM (SELECT to_jsonb(f) FROM t_first f)
     OR (pg_temp.inv(3, 2)).payment_status <> 'cancelled' OR (pg_temp.inv(3, 2)).paid_at IS NOT NULL
  THEN RAISE EXCEPTION 'FAIL: earlier invoices changed by the payment'; END IF;
  RAISE NOTICE 'OK the third order is paid, both cancelled invoices unchanged';

  -- The totals in admin: paid and unpaid are summed from the view.
  IF (SELECT sum(amount_paid_cents) FROM public.invoice_orders WHERE kind = 'course' AND payment_status = 'paid') <> 37500
     OR EXISTS (SELECT 1 FROM public.invoice_orders WHERE kind = 'course' AND payment_status = 'invoiced')
     OR (SELECT count(DISTINCT id) FROM public.invoice_orders) <> (SELECT count(*) FROM public.invoice_orders)
  THEN RAISE EXCEPTION 'FAIL: totals or duplicate ids'; END IF;
  RAISE NOTICE 'OK totals count the paid invoice once, every row has its own id';
END $$;

-- ── 4. A card purchase or a free enrolment after the cancelled invoice ───────
DO $$
DECLARE a public.invoice_orders; e uuid;
BEGIN
  PERFORM pg_temp.course_order(4, 1);
  PERFORM pg_temp.cancel((pg_temp.inv(4, 1)).id);
  a := pg_temp.inv(4, 1);
  e := public.reserve_cohort_seat('a0000000-0000-4000-8000-000000000004', 'c0000000-0000-4000-8000-00000000000a',
    'f0000000-0000-4000-8000-00000000000a', 'bundle', now() + interval '31 minutes');
  UPDATE public.enrollments SET payment_status = 'paid', paid_at = now(), amount_paid_cents = 777, currency_paid = 'USD' WHERE id = e;
  IF to_jsonb(pg_temp.inv(4, 1)) IS DISTINCT FROM to_jsonb(a) THEN RAISE EXCEPTION 'FAIL: card purchase: %', pg_temp.inv(4, 1); END IF;
  RAISE NOTICE 'OK a card purchase does not change the cancelled invoice (currency, purchase type)';

  -- Refunded in Stripe, then a new invoice order.
  UPDATE public.enrollments SET payment_status = 'refunded' WHERE id = e;
  PERFORM pg_temp.course_order(4, 2);
  IF to_jsonb(pg_temp.inv(4, 1)) IS DISTINCT FROM to_jsonb(a) OR (pg_temp.inv(4, 2)).payment_status <> 'invoiced'
  THEN RAISE EXCEPTION 'FAIL: invoice after a refund'; END IF;
  PERFORM pg_temp.cancel((pg_temp.inv(4, 2)).id);
  PERFORM public.enroll_participant('a0000000-0000-4000-8000-000000000004', 'f0000000-0000-4000-8000-00000000000a',
    'a0000000-0000-4000-8000-000000000001');
  IF (SELECT payment_status FROM public.enrollments WHERE id = e) <> 'free'
     OR to_jsonb(pg_temp.inv(4, 1)) IS DISTINCT FROM to_jsonb(a) OR (pg_temp.inv(4, 2)).payment_status <> 'cancelled'
  THEN RAISE EXCEPTION 'FAIL: manual enrolment'; END IF;
  RAISE NOTICE 'OK a refund, a new invoice and a manual enrolment do not change it either';
END $$;

-- ── 5. Removed and restored: the open invoice follows, the cancelled one does not ──
DO $$
DECLARE v_course uuid := 'c0000000-0000-4000-8000-00000000000a'; v_user uuid := 'a0000000-0000-4000-8000-000000000005';
BEGIN
  PERFORM pg_temp.course_order(5, 1);
  PERFORM pg_temp.cancel((pg_temp.inv(5, 1)).id);
  PERFORM pg_temp.course_order(5, 2);
  IF pg_temp.as_user(2, format('SELECT public.remove_enrollment(%L, %L)', v_course, v_user)) <> 'n=1'
     OR (pg_temp.inv(5, 1)).payment_status <> 'cancelled' OR (pg_temp.inv(5, 2)).payment_status <> 'invoiced'
     OR pg_temp.as_user(2, format('SELECT public.restore_enrollment(%L, %L)', v_course, v_user)) <> 'n=1'
     OR (pg_temp.inv(5, 1)).payment_status <> 'cancelled' OR (pg_temp.inv(5, 2)).payment_status <> 'invoiced'
  THEN RAISE EXCEPTION 'FAIL: removed and restored'; END IF;
  RAISE NOTICE 'OK removed and restored with a cancelled and an open invoice';
END $$;

-- ── 6. An order that is taken back (coupon limit) leaves no invoice ──────────
-- The same steps as undoOrder in create-invoice-order: read the invoice, cancel the enrolment, delete that invoice.
DO $$
DECLARE a public.invoice_orders; e uuid; v_undo uuid;
BEGIN
  PERFORM pg_temp.course_order(6, 1);
  PERFORM pg_temp.cancel((pg_temp.inv(6, 1)).id);
  a := pg_temp.inv(6, 1);
  e := pg_temp.course_order(6, 2);
  SET LOCAL ROLE service_role;
  SELECT id INTO STRICT v_undo FROM public.enrollment_invoices WHERE enrollment_id = e AND cancelled_at IS NULL;
  UPDATE public.enrollments SET payment_status = 'cancelled' WHERE id = e AND payment_status = 'invoiced';
  DELETE FROM public.enrollment_invoices WHERE id = v_undo;
  RESET ROLE;
  IF (pg_temp.inv(6, 2)).id IS NOT NULL OR to_jsonb(pg_temp.inv(6, 1)) IS DISTINCT FROM to_jsonb(a)
  THEN RAISE EXCEPTION 'FAIL: order taken back'; END IF;
  -- The buyer orders again between the last two steps: only the order that was taken back is deleted.
  PERFORM pg_temp.course_order(6, 2);
  SELECT id INTO STRICT v_undo FROM public.enrollment_invoices WHERE enrollment_id = e AND cancelled_at IS NULL;
  UPDATE public.enrollments SET payment_status = 'cancelled' WHERE id = e;
  PERFORM pg_temp.course_order(6, 3);
  DELETE FROM public.enrollment_invoices WHERE id = v_undo;
  IF (pg_temp.inv(6, 2)).id IS NOT NULL OR (pg_temp.inv(6, 3)).payment_status IS DISTINCT FROM 'invoiced'
     OR to_jsonb(pg_temp.inv(6, 1)) IS DISTINCT FROM to_jsonb(a)
  THEN RAISE EXCEPTION 'FAIL: order placed while another is taken back'; END IF;
  RAISE NOTICE 'OK an order placed while another is taken back keeps its invoice';
  DELETE FROM public.enrollment_invoices WHERE invoice_company_name = 'Company 6 round 3';
  UPDATE public.enrollments SET payment_status = 'cancelled' WHERE id = e;
  -- A row marked as cancelled but not detached, as the older function leaves it. That one lacked the
  -- condition on cancelled_at, so it also overwrote the date on earlier invoices; hence the deploy order.
  PERFORM pg_temp.course_order(6, 2);
  UPDATE public.enrollments SET payment_status = 'cancelled' WHERE id = e;
  UPDATE public.enrollment_invoices SET cancelled_at = now() WHERE enrollment_id = e AND cancelled_at IS NULL;
  PERFORM pg_temp.course_order(6, 3);
  IF (pg_temp.inv(6, 2)).payment_status <> 'cancelled' OR (pg_temp.inv(6, 3)).payment_status <> 'invoiced'
     OR to_jsonb(pg_temp.inv(6, 1)) IS DISTINCT FROM to_jsonb(a)
  THEN RAISE EXCEPTION 'FAIL: order after one marked as cancelled'; END IF;
  RAISE NOTICE 'OK an order that is taken back leaves no invoice and does not touch the earlier one';
END $$;

-- ── 7. The account is deleted: every invoice stays, without link and contact ─
DO $$
DECLARE v_text text;
BEGIN
  IF pg_temp.as_user(1, $q$SELECT public.delete_user('a0000000-0000-4000-8000-000000000003')$q$) <> 'n=1'
  THEN RAISE EXCEPTION 'FAIL: delete_user'; END IF;
  DELETE FROM auth.users WHERE id = 'a0000000-0000-4000-8000-000000000005';
  IF (SELECT array_agg(payment_status || '/' || COALESCE(invoice_number, '-') ORDER BY invoice_company_name)
        FROM public.invoice_orders WHERE kind = 'course' AND invoice_company_name ~ '^Company [35]')
     IS DISTINCT FROM ARRAY['cancelled/C-1', 'cancelled/C-2', 'paid/C-3', 'cancelled/-', 'invoiced/-']
  THEN RAISE EXCEPTION 'FAIL: invoices after the accounts are deleted'; END IF;
  RAISE NOTICE 'OK all invoices of the deleted accounts are kept with status and number';

  SELECT string_agg(to_jsonb(ei)::text, ' ') INTO v_text FROM public.enrollment_invoices ei WHERE invoice_company_name ~ '^Company [35]';
  IF v_text ~* '@test\.invalid|a0000000-|"Person ' THEN RAISE EXCEPTION 'FAIL: link to the person left: %', v_text; END IF;
  RAISE NOTICE 'OK no account, email or reference left, on the cancelled invoices either';

  IF pg_temp.paid((pg_temp.inv(5, 1)).id) <> 'P0002' OR pg_temp.paid((pg_temp.inv(5, 2)).id) <> 'n=1'
     OR (pg_temp.inv(5, 2)).payment_status <> 'paid' OR (pg_temp.inv(5, 1)).payment_status <> 'cancelled'
  THEN RAISE EXCEPTION 'FAIL: open invoice of a deleted account'; END IF;
  RAISE NOTICE 'OK the open invoice of a deleted account can be marked as paid, the cancelled one cannot';
END $$;

-- ── 8. Access ────────────────────────────────────────────────────────────────
DO $$
BEGIN
  IF pg_temp.as_user(4, $q$SELECT 1 FROM public.invoice_orders WHERE kind = 'course'$q$) <> 'n=0'
     OR pg_temp.as_user(2, 'SELECT 1 FROM public.enrollment_invoices') <> 'n=0'
     OR pg_temp.as_user(4, format('SELECT public.mark_course_invoice_paid(%L)', (pg_temp.inv(6, 3)).id)) <> '42501'
     OR pg_temp.as_user(4, format('SELECT public.mark_course_invoice_sent(%L)', (pg_temp.inv(6, 3)).id)) <> '42501'
     OR pg_temp.as_user(4, format('SELECT public.cancel_course_invoice(%L)', (pg_temp.inv(6, 3)).id)) <> '42501'
     OR pg_temp.as_user(1, 'DELETE FROM public.enrollment_invoices') <> '42501'
  THEN RAISE EXCEPTION 'FAIL: access'; END IF;
  RAISE NOTICE 'OK only admin reads and handles, nobody writes past the RPCs';
END $$;

ROLLBACK;
