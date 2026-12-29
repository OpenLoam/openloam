-- SQL test for migration 20261225130000: a course invoice survives its enrolment.
-- Runs locally with `npm run test:db` (supabase/README.md), never against production.
-- Everything happens in a transaction that is rolled back. Each check prints "OK ..." or raises.

BEGIN;

INSERT INTO auth.users (id, email, instance_id, aud, role)
SELECT ('a0000000-0000-4000-8000-00000000000' || n)::uuid, 'person' || n || '@test.invalid',
       '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated'
FROM generate_series(1, 9) n;
INSERT INTO public.profiles (id, email)
SELECT id, email FROM auth.users WHERE email LIKE 'person%@test.invalid' ON CONFLICT (id) DO NOTHING;
UPDATE public.profiles SET is_admin = true      WHERE id = 'a0000000-0000-4000-8000-000000000001';
UPDATE public.profiles SET is_instructor = true WHERE id = 'a0000000-0000-4000-8000-000000000002';

INSERT INTO public.courses (id, title, slug, is_published, is_free) VALUES
  ('c0000000-0000-4000-8000-00000000000a', 'Course A', 'test-kept-a', true, false),
  ('c0000000-0000-4000-8000-00000000000b', 'Course B', 'test-kept-b', true, false);
INSERT INTO public.cohorts (id, course_id, name, start_date, is_default, max_participants) VALUES
  ('f0000000-0000-4000-8000-00000000000a', 'c0000000-0000-4000-8000-00000000000a', 'A', current_date, true, 20),
  ('f0000000-0000-4000-8000-00000000000b', 'c0000000-0000-4000-8000-00000000000b', 'B', current_date, true, NULL);
INSERT INTO public.course_instructors (course_id, user_id) VALUES
  ('c0000000-0000-4000-8000-00000000000a', 'a0000000-0000-4000-8000-000000000002');
INSERT INTO public.modules (id, course_id, title) VALUES
  ('d0000000-0000-4000-8000-00000000000a', 'c0000000-0000-4000-8000-00000000000a', 'M');
INSERT INTO public.lessons (id, module_id, title) VALUES
  ('e0000000-0000-4000-8000-00000000000a', 'd0000000-0000-4000-8000-00000000000a', 'L');
INSERT INTO public.coupons (id, code, discount_type, discount_value, uses_count) VALUES
  ('b0000000-0000-4000-8000-00000000000a', 'KEPT10', 'percent', 10, 5);

-- order_for(person, course letter, purchase type): an invoice order through the real RPC.
CREATE TEMP TABLE t_order (n int, course text, id uuid) ON COMMIT DROP;
CREATE FUNCTION pg_temp.order_for(p_n int, p_course text, p_type text DEFAULT 'course') RETURNS uuid
LANGUAGE plpgsql AS $$
DECLARE v uuid;
BEGIN
  v := public.create_course_invoice_order(
    ('a0000000-0000-4000-8000-00000000000' || p_n)::uuid, ('c0000000-0000-4000-8000-00000000000' || p_course)::uuid,
    ('f0000000-0000-4000-8000-00000000000' || p_course)::uuid, p_type, 'EUR',
    'Company ' || p_n, '556000-000' || p_n, 'Street ' || p_n, 'person' || p_n || '@test.invalid', 'Person ' || p_n, 'SE',
    80000, 25, 20000, 'Moms', 'KEPT10', 8000);
  UPDATE public.enrollment_invoices SET coupon_id = 'b0000000-0000-4000-8000-00000000000a' WHERE enrollment_id = v;
  INSERT INTO t_order VALUES (p_n, p_course, v);
  RETURN v;
END $$;
CREATE FUNCTION pg_temp.ord(p_n int, p_course text DEFAULT 'a') RETURNS uuid
LANGUAGE sql AS $$ SELECT id FROM t_order WHERE n = p_n AND course = p_course $$;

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

-- 3 = paid, 4 = unpaid and not sent, 5 = unpaid and sent, 6 = access removed while unpaid,
-- 7 = cancelled, 8 = unpaid, the course is deleted before the account, 9 = unpaid, keeps the account
SELECT pg_temp.order_for(3, 'a', 'bundle'), pg_temp.order_for(4, 'a'), pg_temp.order_for(5, 'a'),
       pg_temp.order_for(6, 'a'), pg_temp.order_for(7, 'a'), pg_temp.order_for(8, 'b'), pg_temp.order_for(9, 'a');

SELECT set_config('request.jwt.claims', '{"sub":"a0000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
SELECT public.mark_course_invoice_sent(pg_temp.ord(3), '2026-1', '2026-12-01');
SELECT public.mark_course_invoice_paid(pg_temp.ord(3));
SELECT public.mark_course_invoice_sent(pg_temp.ord(5), '2026-2', '2026-12-02');
SELECT public.remove_enrollment('c0000000-0000-4000-8000-00000000000a', 'a0000000-0000-4000-8000-000000000006');
SELECT public.cancel_course_invoice(pg_temp.ord(7));
INSERT INTO public.lesson_progress (user_id, lesson_id)
SELECT ('a0000000-0000-4000-8000-00000000000' || n)::uuid, 'e0000000-0000-4000-8000-00000000000a' FROM generate_series(3, 5) n;
INSERT INTO public.instructor_fees (enrollment_id, instructor_id, course_id, user_id, amount_cents, currency)
VALUES (pg_temp.ord(3), 'a0000000-0000-4000-8000-000000000002', 'c0000000-0000-4000-8000-00000000000a',
        'a0000000-0000-4000-8000-000000000003', 1000, 'EUR')
ON CONFLICT DO NOTHING;

CREATE TEMP TABLE t_before ON COMMIT DROP AS SELECT * FROM public.invoice_orders WHERE kind = 'course';

-- ── 1. delete_user (admin): paid and removed ─────────────────────────────────
DO $$
DECLARE v text;
BEGIN
  v := pg_temp.as_user(1, $q$SELECT public.delete_user('a0000000-0000-4000-8000-000000000003')$q$);
  IF v <> 'n=1' THEN RAISE EXCEPTION 'FAIL: delete_user (paid): %', v; END IF;
  v := pg_temp.as_user(1, $q$SELECT public.delete_user('a0000000-0000-4000-8000-000000000006')$q$);
  IF v <> 'n=1' THEN RAISE EXCEPTION 'FAIL: delete_user (removed): %', v; END IF;
  RAISE NOTICE 'OK delete_user works with course invoices';
END $$;

-- ── 2. delete-account: the RPC, then the delete the Auth server makes ───────
SELECT public.pseudonymize_account(('a0000000-0000-4000-8000-00000000000' || n)::uuid) FROM generate_series(4, 5) n;
DELETE FROM auth.users WHERE id IN ('a0000000-0000-4000-8000-000000000004', 'a0000000-0000-4000-8000-000000000005');
-- Without the RPC too: delete-account goes on when pseudonymisation fails.
DELETE FROM auth.users WHERE id = 'a0000000-0000-4000-8000-000000000007';

DO $$
DECLARE r record; v_n int;
BEGIN
  SELECT count(*) INTO v_n FROM public.invoice_orders WHERE kind = 'course';
  IF v_n <> (SELECT count(*) FROM t_before) THEN RAISE EXCEPTION 'FAIL: % invoices left', v_n; END IF;
  RAISE NOTICE 'OK every course invoice is still listed, once';

  FOR r IN
    SELECT b.*, a.id AS a_id FROM t_before b
    LEFT JOIN public.invoice_orders a ON a.id = b.id
      AND (a.purchase_type, a.payment_status, a.currency_paid, a.created_at, a.net_amount_cents, a.tax_rate, a.tax_amount_cents,
           a.item_title, a.course_id, a.invoice_company_name, a.invoice_org_nr, a.invoice_address)
        = (b.purchase_type, b.payment_status, b.currency_paid, b.created_at, b.net_amount_cents, b.tax_rate, b.tax_amount_cents,
           b.item_title, b.course_id, b.invoice_company_name, b.invoice_org_nr, b.invoice_address)
      AND (a.tax_name, a.invoice_number, a.invoice_sent_at, a.paid_at, a.coupon_code, a.discount_cents, a.amount_paid_cents)
        IS NOT DISTINCT FROM (b.tax_name, b.invoice_number, b.invoice_sent_at, b.paid_at, b.coupon_code, b.discount_cents, b.amount_paid_cents)
  LOOP
    IF r.a_id IS NULL THEN RAISE EXCEPTION 'FAIL: invoice changed: % %', r.invoice_company_name, r.payment_status; END IF;
  END LOOP;
  RAISE NOTICE 'OK company, number, dates, amounts, tax, course and status are as before';

  IF (SELECT array_agg(payment_status ORDER BY invoice_company_name) FROM public.invoice_orders
       WHERE kind = 'course' AND id IN (pg_temp.ord(3), pg_temp.ord(4), pg_temp.ord(5), pg_temp.ord(6), pg_temp.ord(7)))
     <> ARRAY['paid', 'invoiced', 'invoiced', 'invoiced', 'cancelled'] THEN RAISE EXCEPTION 'FAIL: statuses'; END IF;
  RAISE NOTICE 'OK paid, unpaid, removed and cancelled keep their status';
END $$;

DO $$
DECLARE v_text text;
BEGIN
  SELECT string_agg(to_jsonb(ei)::text, ' ') INTO v_text FROM public.enrollment_invoices ei
   WHERE enrollment_id IN (pg_temp.ord(3), pg_temp.ord(4), pg_temp.ord(5), pg_temp.ord(6), pg_temp.ord(7));
  IF v_text ~* '@test\.invalid|a0000000-|"Person ' THEN RAISE EXCEPTION 'FAIL: link to the person left: %', v_text; END IF;
  IF EXISTS (SELECT 1 FROM public.enrollments WHERE id IN (pg_temp.ord(3), pg_temp.ord(4), pg_temp.ord(5), pg_temp.ord(6), pg_temp.ord(7)))
  THEN RAISE EXCEPTION 'FAIL: enrolment left'; END IF;
  RAISE NOTICE 'OK no account, email or reference left on the kept invoices';

  IF EXISTS (SELECT 1 FROM public.profiles WHERE email ~ '^person[34567]@')
     OR EXISTS (SELECT 1 FROM public.lesson_progress WHERE lesson_id = 'e0000000-0000-4000-8000-00000000000a')
  THEN RAISE EXCEPTION 'FAIL: personal data left'; END IF;
  RAISE NOTICE 'OK profile, enrolment and progress are deleted as before';

  IF public._cohort_seats_taken('f0000000-0000-4000-8000-00000000000a', NULL) <> 1 THEN RAISE EXCEPTION 'FAIL: seats'; END IF;
  IF (SELECT uses_count FROM public.coupons WHERE code = 'KEPT10') <> 4 THEN RAISE EXCEPTION 'FAIL: coupon count'; END IF;
  IF (SELECT count(*) FROM public.instructor_fees
       WHERE amount_cents = 1000 AND status = 'pending' AND enrollment_id IS NULL AND user_id IS NULL) <> 1
  THEN RAISE EXCEPTION 'FAIL: instructor fee'; END IF;
  RAISE NOTICE 'OK seats are free, coupon count and instructor fee unchanged';
END $$;

-- An invoice whose enrolment is left alone is untouched.
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.enrollment_invoices WHERE enrollment_id = pg_temp.ord(9) AND detached_at IS NULL
                   AND invoice_email = 'person9@test.invalid' AND invoice_reference = 'Person 9' AND payment_status IS NULL)
  THEN RAISE EXCEPTION 'FAIL: live invoice changed'; END IF;
  RAISE NOTICE 'OK other invoices untouched';
END $$;

-- ── 3. Admin can still handle an unpaid invoice of a deleted account ─────────
DO $$
DECLARE v text; r record;
BEGIN
  v := pg_temp.as_user(1, format('SELECT public.mark_course_invoice_sent(%L, %L, %L)', pg_temp.ord(4), ' 2026-9 ', '2026-12-20'));
  SELECT * INTO r FROM public.invoice_orders WHERE id = pg_temp.ord(4);
  IF v <> 'n=1' OR r.invoice_number <> '2026-9' OR r.invoice_sent_at <> '2026-12-20' OR r.payment_status <> 'invoiced'
  THEN RAISE EXCEPTION 'FAIL: sent: % %', v, r; END IF;
  v := pg_temp.as_user(1, format('SELECT public.mark_course_invoice_paid(%L)', pg_temp.ord(4)));
  SELECT * INTO r FROM public.invoice_orders WHERE id = pg_temp.ord(4);
  IF v <> 'n=1' OR r.payment_status <> 'paid' OR r.amount_paid_cents <> 100000 OR r.paid_at IS NULL
  THEN RAISE EXCEPTION 'FAIL: paid: % %', v, r; END IF;
  RAISE NOTICE 'OK kept invoice marked as sent and paid';

  v := pg_temp.as_user(1, format('SELECT public.cancel_course_invoice(%L)', pg_temp.ord(5)));
  SELECT * INTO r FROM public.invoice_orders WHERE id = pg_temp.ord(5);
  IF v <> 'n=1' OR r.payment_status <> 'cancelled' THEN RAISE EXCEPTION 'FAIL: cancel: % %', v, r; END IF;
  IF (SELECT uses_count FROM public.coupons WHERE code = 'KEPT10') <> 3 THEN RAISE EXCEPTION 'FAIL: coupon not released once'; END IF;
  RAISE NOTICE 'OK kept invoice cancelled, coupon released once';

  IF pg_temp.as_user(1, format('SELECT public.cancel_course_invoice(%L)', pg_temp.ord(5))) <> 'P0002'
     OR pg_temp.as_user(1, format('SELECT public.mark_course_invoice_paid(%L)', pg_temp.ord(5))) <> 'P0002'
     OR pg_temp.as_user(1, format('SELECT public.mark_course_invoice_sent(%L)', pg_temp.ord(4))) <> 'P0002'
     OR pg_temp.as_user(1, format('SELECT public.cancel_course_invoice(%L)', pg_temp.ord(3))) <> 'P0002'
     OR pg_temp.as_user(1, format('SELECT public.mark_course_invoice_paid(%L)', gen_random_uuid())) <> 'P0002'
  THEN RAISE EXCEPTION 'FAIL: settled invoice could be changed'; END IF;
  RAISE NOTICE 'OK paid and cancelled kept invoices cannot be changed again';
END $$;

-- ── 4. A deleted course: the invoice stays and follows the account's life ────
-- A course with an invoice cannot be deleted (purchased_items_kept.sql). The snapshot is the
-- second line of defence, so it is still tested here, with that trigger switched off in this transaction.
DO $$
DECLARE v text;
BEGIN
  v := pg_temp.as_user(1, $q$DELETE FROM public.courses WHERE id = 'c0000000-0000-4000-8000-00000000000b'$q$);
  IF v <> 'P0001' THEN RAISE EXCEPTION 'FAIL: a course with an invoice could be deleted: %', v; END IF;
  RAISE NOTICE 'OK a course with an invoice cannot be deleted';
END $$;
ALTER TABLE public.courses DISABLE TRIGGER courses_keep_purchased;
DO $$
DECLARE r record; v text;
BEGIN
  v := pg_temp.as_user(1, $q$DELETE FROM public.courses WHERE id = 'c0000000-0000-4000-8000-00000000000b'$q$);
  SELECT * INTO r FROM public.invoice_orders WHERE id = pg_temp.ord(8, 'b');
  IF v <> 'n=1' OR r.item_title IS DISTINCT FROM 'Course B' OR r.course_id IS NOT NULL OR r.payment_status <> 'invoiced'
     OR r.user_id <> 'a0000000-0000-4000-8000-000000000008' OR r.invoice_email <> 'person8@test.invalid'
  THEN RAISE EXCEPTION 'FAIL: deleted course: % %', v, r; END IF;
  RAISE NOTICE 'OK invoice kept with title and contact when the course is deleted';

  DELETE FROM auth.users WHERE id = 'a0000000-0000-4000-8000-000000000008';
  SELECT * INTO r FROM public.invoice_orders WHERE id = pg_temp.ord(8, 'b');
  IF r.item_title IS DISTINCT FROM 'Course B' OR r.user_id IS NOT NULL OR r.invoice_email IS NOT NULL
     OR r.invoice_reference IS NOT NULL OR r.invoice_company_name <> 'Company 8' OR r.payment_status <> 'invoiced'
  THEN RAISE EXCEPTION 'FAIL: account deleted after the course: %', r; END IF;
  RAISE NOTICE 'OK the link disappears when the account is deleted later';

  -- Course deleted after the account: nothing more is lost.
  DELETE FROM public.courses WHERE id = 'c0000000-0000-4000-8000-00000000000a';
  SELECT * INTO r FROM public.invoice_orders WHERE id = pg_temp.ord(3);
  IF r.item_title IS DISTINCT FROM 'Course A' OR r.course_id IS NOT NULL OR r.payment_status <> 'paid' OR r.amount_paid_cents <> 100000
  THEN RAISE EXCEPTION 'FAIL: course deleted after the account: %', r; END IF;
  IF (SELECT count(*) FROM public.invoice_orders WHERE kind = 'course' AND id IN (SELECT id FROM t_order)) <> 7
  THEN RAISE EXCEPTION 'FAIL: number of invoices'; END IF;
  RAISE NOTICE 'OK all invoices left after both courses are deleted';
END $$;
ALTER TABLE public.courses ENABLE TRIGGER courses_keep_purchased;

-- ── 5. Access: only admin reads, nobody writes past the RPCs ─────────────────
DO $$
DECLARE v text;
BEGIN
  IF pg_temp.as_user(1, 'SELECT 1 FROM public.enrollment_invoices WHERE detached_at IS NOT NULL') <> 'n=7'
     OR pg_temp.as_user(1, $q$SELECT 1 FROM public.invoice_orders WHERE kind = 'course'$q$) <> 'n=7'
  THEN RAISE EXCEPTION 'FAIL: admin cannot read kept invoices'; END IF;
  -- 2 = the course's instructor, 9 = a participant whose own course was deleted
  IF pg_temp.as_user(2, 'SELECT 1 FROM public.enrollment_invoices') <> 'n=0'
     OR pg_temp.as_user(9, 'SELECT 1 FROM public.enrollment_invoices') <> 'n=0'
     OR pg_temp.as_user(9, 'SELECT 1 FROM public.invoice_orders') <> 'n=0'
  THEN RAISE EXCEPTION 'FAIL: someone else can read course invoices'; END IF;
  RAISE NOTICE 'OK only admin reads';

  IF pg_temp.as_user(1, 'DELETE FROM public.enrollment_invoices') <> '42501'
     OR pg_temp.as_user(1, $q$UPDATE public.enrollment_invoices SET payment_status = 'paid'$q$) <> '42501'
     OR pg_temp.as_user(9, 'DELETE FROM public.enrollment_invoices') <> '42501'
     OR pg_temp.as_user(9, format('SELECT public.mark_course_invoice_paid(%L)', pg_temp.ord(9))) <> '42501'
     OR pg_temp.as_user(9, format('SELECT public.cancel_course_invoice(%L)', pg_temp.ord(9))) <> '42501'
     OR pg_temp.as_user(9, format('SELECT public.mark_course_invoice_sent(%L)', pg_temp.ord(9))) <> '42501'
  THEN RAISE EXCEPTION 'FAIL: write allowed'; END IF;
  RAISE NOTICE 'OK no direct writes, RPCs only for admin';

  IF has_table_privilege('anon', 'public.enrollment_invoices', 'SELECT') OR has_table_privilege('anon', 'public.invoice_orders', 'SELECT')
     OR has_function_privilege('authenticated', 'public.detach_enrollment_invoice()', 'EXECUTE')
     OR has_function_privilege('anon', 'public.keep_course_title_on_invoices()', 'EXECUTE')
  THEN RAISE EXCEPTION 'FAIL: rights for anon or on the trigger functions'; END IF;
  RAISE NOTICE 'OK no rights for anon, trigger functions closed';
END $$;

ROLLBACK;
