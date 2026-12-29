-- SQL test for migration 20261207120000: purchases store coupon_id and the release happens by id.
-- Runs locally against `supabase start` (never against production):
--   docker exec -i supabase_db_<project_id> psql -U postgres -v ON_ERROR_STOP=1 -X < supabase/tests/kupong_id_pa_kop.sql
-- Everything is rolled back. Every check prints "OK ..." or raises an error.

BEGIN;

INSERT INTO auth.users (id, email, instance_id, aud, role)
VALUES
  ('a0000000-0000-4000-8000-000000000001', 'admin@test.invalid', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated'),
  ('a0000000-0000-4000-8000-000000000002', 'kund@test.invalid',  '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated');
INSERT INTO public.profiles (id, email)
SELECT id, email FROM auth.users WHERE email LIKE '%@test.invalid' ON CONFLICT (id) DO NOTHING;
UPDATE public.profiles SET is_admin = true WHERE id = 'a0000000-0000-4000-8000-000000000001';

-- The old (deleted) and the new coupon share a code: the scenario that release by code got wrong.
INSERT INTO public.coupons (id, code, discount_type, discount_value, uses_count, deleted_at)
VALUES ('c0000000-0000-4000-8000-000000000001', 'VAR25', 'percent', 25, 1, now());
INSERT INTO public.coupons (id, code, discount_type, discount_value, uses_count)
VALUES ('c0000000-0000-4000-8000-000000000002', 'VAR25', 'percent', 10, 2);

INSERT INTO public.services (id, title, slug, price_cents, price_company_cents, is_published)
VALUES ('b0000000-0000-4000-8000-00000000000a', 'Testtjänst', 'test-tjanst-264', 100000, 80000, true);
INSERT INTO public.courses (id, title, slug, is_published, is_free, price_cents)
VALUES ('c1000000-0000-4000-8000-00000000000a', 'Testkurs 264', 'test-kurs-264', true, false, 100000);

-- Service invoices: 1 = with id (the old coupon), 2 = without id (older row, code), 3 = without coupon.
INSERT INTO public.service_purchases (id, service_id, user_id, payment_status, currency_paid,
  invoice_company_name, invoice_org_nr, invoice_address, invoice_email, invoice_country,
  net_amount_cents, tax_rate, tax_amount_cents, tax_name, coupon_code, coupon_id)
VALUES
  ('f1000000-0000-4000-8000-000000000001', 'b0000000-0000-4000-8000-00000000000a', 'a0000000-0000-4000-8000-000000000002', 'invoiced', 'SEK',
   'Test AB', '556677-8899', 'Gatan 1', 'e@test.invalid', 'SE', 80000, 25, 20000, 'moms', 'VAR25', 'c0000000-0000-4000-8000-000000000001'),
  ('f1000000-0000-4000-8000-000000000002', 'b0000000-0000-4000-8000-00000000000a', 'a0000000-0000-4000-8000-000000000002', 'invoiced', 'SEK',
   'Test AB', '556677-8899', 'Gatan 1', 'e@test.invalid', 'SE', 80000, 25, 20000, 'moms', 'VAR25', NULL),
  ('f1000000-0000-4000-8000-000000000003', 'b0000000-0000-4000-8000-00000000000a', 'a0000000-0000-4000-8000-000000000002', 'invoiced', 'SEK',
   'Test AB', '556677-8899', 'Gatan 1', 'e@test.invalid', 'SE', 80000, 25, 20000, 'moms', NULL, NULL);

-- Course invoice with id (the old coupon).
INSERT INTO public.cohorts (id, course_id, name, start_date, is_default)
VALUES ('f0000000-0000-4000-8000-00000000000a', 'c1000000-0000-4000-8000-00000000000a', 'Omgång', current_date, true);
INSERT INTO public.enrollments (id, user_id, course_id, cohort_id, payment_status, purchase_type, currency_paid)
VALUES ('e1000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000002', 'c1000000-0000-4000-8000-00000000000a', 'f0000000-0000-4000-8000-00000000000a', 'invoiced', 'course', 'SEK');
INSERT INTO public.enrollment_invoices (id, enrollment_id, invoice_company_name, invoice_org_nr, invoice_address, invoice_email,
  net_amount_cents, tax_rate, tax_amount_cents, tax_name, coupon_code, coupon_id)
VALUES ('e1000000-0000-4000-8000-000000000001', 'e1000000-0000-4000-8000-000000000001', 'Test AB', '556677-8899', 'Gatan 1', 'e@test.invalid',
  80000, 25, 20000, 'moms', 'VAR25', 'c0000000-0000-4000-8000-000000000001');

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
    RETURN 'n=' || n;
  EXCEPTION WHEN OTHERS THEN
    RESET ROLE;
    RETURN 'fel ' || SQLSTATE || ': ' || SQLERRM;
  END;
END $$;
GRANT ALL ON FUNCTION pg_temp.as_user(uuid, text) TO PUBLIC;

DO $$
DECLARE
  v_admin uuid := 'a0000000-0000-4000-8000-000000000001';
  v_user  uuid := 'a0000000-0000-4000-8000-000000000002';
  v_old   uuid := 'c0000000-0000-4000-8000-000000000001';
  v_new   uuid := 'c0000000-0000-4000-8000-000000000002';
  r text;
BEGIN
  -- 1. The columns exist and the FK is ON DELETE SET NULL.
  IF (SELECT count(*) FROM information_schema.columns
       WHERE table_schema = 'public' AND column_name = 'coupon_id'
         AND table_name IN ('payments', 'service_purchases', 'enrollment_invoices')) <> 3 THEN
    RAISE EXCEPTION 'FAIL: coupon_id is missing on one of payments/service_purchases/enrollment_invoices';
  END IF;
  IF (SELECT count(*) FROM pg_constraint
       WHERE contype = 'f' AND confrelid = 'public.coupons'::regclass AND confdeltype = 'n'
         AND conrelid IN ('public.payments'::regclass, 'public.service_purchases'::regclass, 'public.enrollment_invoices'::regclass)) <> 3 THEN
    RAISE EXCEPTION 'FAIL: coupon_id should be an FK to coupons with ON DELETE SET NULL';
  END IF;
  RAISE NOTICE 'OK columns and FK (SET NULL)';

  -- 2. Release by id decrements exactly that row, never the other with the same code, never below 0.
  PERFORM public._decrement_coupon_uses_by_id(v_old);
  IF (SELECT uses_count FROM public.coupons WHERE id = v_old) <> 0 OR (SELECT uses_count FROM public.coupons WHERE id = v_new) <> 2 THEN
    RAISE EXCEPTION 'FAIL: release by id should only hit the given row';
  END IF;
  PERFORM public._decrement_coupon_uses_by_id(v_old);
  IF (SELECT uses_count FROM public.coupons WHERE id = v_old) <> 0 THEN
    RAISE EXCEPTION 'FAIL: uses_count must never become negative';
  END IF;
  UPDATE public.coupons SET uses_count = 1 WHERE id = v_old;
  RAISE NOTICE 'OK release by id only hits that row, never below 0';

  -- 3. Cancel a service invoice with id: the (deleted) row is decremented, the new one with the same code is not touched.
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_admin, 'role', 'authenticated')::text, true);
  PERFORM public.cancel_service_invoice('f1000000-0000-4000-8000-000000000001');
  IF (SELECT uses_count FROM public.coupons WHERE id = v_old) <> 0 OR (SELECT uses_count FROM public.coupons WHERE id = v_new) <> 2 THEN
    RAISE EXCEPTION 'FAIL: cancel_service_invoice with id should release the right coupon (old 0, new 2)';
  END IF;
  RAISE NOTICE 'OK cancel_service_invoice releases by id';

  -- 4. A row without id falls back to the code: the active row with the code is decremented.
  PERFORM public.cancel_service_invoice('f1000000-0000-4000-8000-000000000002');
  IF (SELECT uses_count FROM public.coupons WHERE id = v_new) <> 1 THEN
    RAISE EXCEPTION 'FAIL: a row without id should release by code (new 1)';
  END IF;
  RAISE NOTICE 'OK code fallback for rows without id';

  -- 5. Without a coupon nothing is touched.
  PERFORM public.cancel_service_invoice('f1000000-0000-4000-8000-000000000003');
  IF (SELECT uses_count FROM public.coupons WHERE id = v_new) <> 1 THEN
    RAISE EXCEPTION 'FAIL: an invoice without a coupon should not touch any coupon';
  END IF;
  RAISE NOTICE 'OK an invoice without a coupon touches no coupon';

  -- 6. Cancel a course invoice with id: the old row (1 -> 0), the new one unchanged.
  UPDATE public.coupons SET uses_count = 1 WHERE id = v_old;
  PERFORM public.cancel_course_invoice('e1000000-0000-4000-8000-000000000001');
  IF (SELECT uses_count FROM public.coupons WHERE id = v_old) <> 0 OR (SELECT uses_count FROM public.coupons WHERE id = v_new) <> 1 THEN
    RAISE EXCEPTION 'FAIL: cancel_course_invoice with id should release the right coupon';
  END IF;
  RAISE NOTICE 'OK cancel_course_invoice releases by id';

  -- 7. Permissions: an ordinary user is denied cancellation and the release function; anon cannot reach it.
  UPDATE public.service_purchases SET payment_status = 'invoiced', cancelled_at = NULL WHERE id = 'f1000000-0000-4000-8000-000000000001';
  r := pg_temp.as_user(v_user, 'SELECT public.cancel_service_invoice(''f1000000-0000-4000-8000-000000000001'')');
  IF r NOT LIKE 'fel 42501%' THEN RAISE EXCEPTION 'FAIL: non-admin should be denied cancel_service_invoice, got %', r; END IF;
  r := pg_temp.as_user(v_user, 'SELECT public._decrement_coupon_uses_by_id(''c0000000-0000-4000-8000-000000000002'')');
  IF r NOT LIKE 'fel 42501%' THEN RAISE EXCEPTION 'FAIL: authenticated should not be able to call _decrement_coupon_uses_by_id, got %', r; END IF;
  IF has_function_privilege('anon', 'public._decrement_coupon_uses_by_id(uuid)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public._decrement_coupon_uses_by_id(uuid)', 'EXECUTE')
     OR NOT has_function_privilege('service_role', 'public._decrement_coupon_uses_by_id(uuid)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.cancel_service_invoice(uuid)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.cancel_course_invoice(uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION 'FAIL: wrong function privileges';
  END IF;
  RAISE NOTICE 'OK permissions';

  -- 8. A hard delete of the coupon clears the pointer (the code fallback takes over).
  DELETE FROM public.coupons WHERE id = v_old;
  IF (SELECT coupon_id FROM public.service_purchases WHERE id = 'f1000000-0000-4000-8000-000000000001') IS NOT NULL THEN
    RAISE EXCEPTION 'FAIL: ON DELETE SET NULL should clear coupon_id';
  END IF;
  RAISE NOTICE 'OK ON DELETE SET NULL';
  -- 9. A new course invoice order on a reused enrollment has no coupon_id; the cancelled invoice keeps its own.
  UPDATE public.enrollment_invoices SET coupon_id = v_new, coupon_code = 'VAR25' WHERE enrollment_id = 'e1000000-0000-4000-8000-000000000001';
  PERFORM public.create_course_invoice_order(v_user, 'c1000000-0000-4000-8000-00000000000a', 'f0000000-0000-4000-8000-00000000000a',
    'course', 'SEK', 'Test AB', '556677-8899', 'Gatan 1', 'e@test.invalid', NULL, 'SE', 80000, 25, 20000, 'moms', NULL, 0);
  IF (SELECT array_agg(coupon_id ORDER BY cancelled_at) FROM public.enrollment_invoices WHERE enrollment_id = 'e1000000-0000-4000-8000-000000000001')
     IS DISTINCT FROM ARRAY[v_new, NULL]::uuid[] THEN
    RAISE EXCEPTION 'FAIL: a new order without a coupon should have no coupon_id, and the cancelled one keep its own';
  END IF;
  RAISE NOTICE 'OK a new order does not inherit coupon_id';
END $$;

ROLLBACK;
