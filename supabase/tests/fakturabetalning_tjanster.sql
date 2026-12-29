-- SQL test for migration 20261203100000: invoice orders for services.
-- Runs locally against `supabase start` (never against production):
--   (echo BEGIN; cat supabase/migrations/20261203100000_invoice_orders_services.sql; cat supabase/tests/fakturabetalning_tjanster.sql) \
--     | docker exec -i supabase_db_<project_id> psql -U postgres -v ON_ERROR_STOP=1 -X
-- (the first line puts the migration in the same transaction if it is not already applied; if it is, the
--  test can be run on its own). Everything is rolled back. Every check prints "OK ..." or raises an error.

BEGIN;

INSERT INTO auth.users (id, email, instance_id, aud, role)
VALUES
  ('a0000000-0000-4000-8000-000000000001', 'admin@test.invalid',  '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated'),
  ('a0000000-0000-4000-8000-000000000002', 'kund@test.invalid',   '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated'),
  ('a0000000-0000-4000-8000-000000000003', 'kund2@test.invalid',  '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated');
INSERT INTO public.profiles (id, email)
SELECT id, email FROM auth.users WHERE email LIKE '%@test.invalid' ON CONFLICT (id) DO NOTHING;
UPDATE public.profiles SET is_admin = true WHERE id = 'a0000000-0000-4000-8000-000000000001';

INSERT INTO public.services (id, title, slug, price_cents, price_company_cents, is_published)
VALUES ('b0000000-0000-4000-8000-00000000000a', 'Testtjänst', 'test-tjanst-102', 100000, 80000, true);

-- Buyer 1: an invoice order (as the edge function creates it, with service_role = postgres here).
INSERT INTO public.service_purchases (id, service_id, user_id, payment_status, currency_paid,
  invoice_company_name, invoice_org_nr, invoice_address, invoice_email, invoice_country,
  net_amount_cents, tax_rate, tax_amount_cents, tax_name)
VALUES ('f1000000-0000-4000-8000-000000000001', 'b0000000-0000-4000-8000-00000000000a',
  'a0000000-0000-4000-8000-000000000002', 'invoiced', 'SEK',
  'Test AB', '556677-8899', 'Gatan 1, 111 22 Stad', 'ekonomi@test.invalid', 'SE',
  80000, 25, 20000, 'moms');
INSERT INTO public.service_purchases (id, service_id, user_id, payment_status, currency_paid,
  invoice_company_name, invoice_org_nr, invoice_address, invoice_email, invoice_country,
  net_amount_cents, tax_rate, tax_amount_cents, tax_name)
VALUES ('f1000000-0000-4000-8000-000000000002', 'b0000000-0000-4000-8000-00000000000a',
  'a0000000-0000-4000-8000-000000000002', 'invoiced', 'SEK',
  'Test AB', '556677-8899', 'Gatan 1, 111 22 Stad', 'ekonomi@test.invalid', 'SE',
  80000, 25, 20000, 'moms');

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

CREATE FUNCTION pg_temp.as_anon(p_sql text) RETURNS text
LANGUAGE plpgsql AS $$
DECLARE n int;
BEGIN
  PERFORM set_config('request.jwt.claims', '', true);
  SET LOCAL ROLE anon;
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
GRANT ALL ON FUNCTION pg_temp.as_anon(text) TO PUBLIC;

CREATE FUNCTION pg_temp.expect(p_label text, p_got text, p_want text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  IF p_got NOT LIKE p_want THEN
    RAISE EXCEPTION '% — expected "%", got "%"', p_label, p_want, p_got;
  END IF;
  RAISE NOTICE 'OK % (%)', p_label, p_got;
END $$;

DO $$
DECLARE
  v_admin uuid := 'a0000000-0000-4000-8000-000000000001';
  v_kund  uuid := 'a0000000-0000-4000-8000-000000000002';
  v_kund2 uuid := 'a0000000-0000-4000-8000-000000000003';
  s  uuid := 'b0000000-0000-4000-8000-00000000000a';
  p1 uuid := 'f1000000-0000-4000-8000-000000000001';
  p2 uuid := 'f1000000-0000-4000-8000-000000000002';
BEGIN
  -- ── Users cannot create/change purchase rows ──────────────────────────────
  PERFORM pg_temp.expect('1a user cannot create an invoiced row',
    pg_temp.as_user(v_kund2, format($q$INSERT INTO public.service_purchases (service_id, user_id, payment_status) VALUES (%L, %L, 'invoiced')$q$, s, v_kund2)), 'fel%');
  PERFORM pg_temp.expect('1b user cannot create a paid row',
    pg_temp.as_user(v_kund2, format($q$INSERT INTO public.service_purchases (service_id, user_id, payment_status) VALUES (%L, %L, 'paid')$q$, s, v_kund2)), 'fel%');
  PERFORM pg_temp.expect('1c user cannot update their row to paid',
    pg_temp.as_user(v_kund, format($q$UPDATE public.service_purchases SET payment_status = 'paid' WHERE id = %L$q$, p1)), 'n=0');
  PERFORM pg_temp.expect('1d user sees their own row',
    pg_temp.as_user(v_kund, format('SELECT 1 FROM public.service_purchases WHERE id = %L', p1)), 'n=1');
  PERFORM pg_temp.expect('1e another user does not see the row',
    pg_temp.as_user(v_kund2, format('SELECT 1 FROM public.service_purchases WHERE id = %L', p1)), 'n=0');
  PERFORM pg_temp.expect('1f anon does not see the row',
    pg_temp.as_anon(format('SELECT 1 FROM public.service_purchases WHERE id = %L', p1)), 'n=0');

  -- ── RPCs require admin ───────────────────────────────────────────────────
  PERFORM pg_temp.expect('2a user is denied mark_service_invoice_paid',
    pg_temp.as_user(v_kund, format('SELECT public.mark_service_invoice_paid(%L)', p1)), 'fel 42501%');
  PERFORM pg_temp.expect('2b user is denied mark_service_invoice_sent',
    pg_temp.as_user(v_kund, format('SELECT public.mark_service_invoice_sent(%L, %L, NULL)', p1, 'F-1')), 'fel 42501%');
  PERFORM pg_temp.expect('2c user is denied cancel_service_invoice',
    pg_temp.as_user(v_kund, format('SELECT public.cancel_service_invoice(%L)', p1)), 'fel 42501%');
  PERFORM pg_temp.expect('2d anon is denied (no execute)',
    pg_temp.as_anon(format('SELECT public.mark_service_invoice_paid(%L)', p1)), 'fel 42501%');
  IF has_function_privilege('anon', 'public.mark_service_invoice_paid(uuid)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.mark_service_invoice_sent(uuid,text,date)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.cancel_service_invoice(uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION '2e anon has execute on an invoice RPC';
  END IF;
  RAISE NOTICE 'OK 2e anon lacks execute';

  -- ── Admin: fakturerad, betald, makulerad ──────────────────────────────────
  PERFORM pg_temp.expect('3a admin marks as invoiced',
    pg_temp.as_user(v_admin, format('SELECT public.mark_service_invoice_sent(%L, %L, %L)', p1, ' F-2026-1 ', '2026-12-05')), 'n=1');
  IF (SELECT invoice_number || '/' || invoice_sent_at FROM public.service_purchases WHERE id = p1) <> 'F-2026-1/2026-12-05' THEN
    RAISE EXCEPTION '3b invoice number/date came out wrong';
  END IF;
  RAISE NOTICE 'OK 3b invoice number trimmed and date set';
  PERFORM pg_temp.expect('3c admin marks as paid',
    pg_temp.as_user(v_admin, format('SELECT public.mark_service_invoice_paid(%L)', p1)), 'n=1');
  IF (SELECT payment_status || '/' || amount_paid_cents || '/' || (paid_at IS NOT NULL)::text FROM public.service_purchases WHERE id = p1) <> 'paid/100000/true' THEN
    RAISE EXCEPTION '3d status/amount/paid_at came out wrong';
  END IF;
  RAISE NOTICE 'OK 3d paid with gross 100000 and paid_at';
  PERFORM pg_temp.expect('3e paid cannot be marked again',
    pg_temp.as_user(v_admin, format('SELECT public.mark_service_invoice_paid(%L)', p1)), 'fel P0002%');
  PERFORM pg_temp.expect('3f paid cannot be cancelled',
    pg_temp.as_user(v_admin, format('SELECT public.cancel_service_invoice(%L)', p1)), 'fel P0002%');
  PERFORM pg_temp.expect('3g admin cancels an unpaid one',
    pg_temp.as_user(v_admin, format('SELECT public.cancel_service_invoice(%L)', p2)), 'n=1');
  IF (SELECT payment_status || '/' || (cancelled_at IS NOT NULL)::text FROM public.service_purchases WHERE id = p2) <> 'cancelled/true' THEN
    RAISE EXCEPTION '3h cancellation came out wrong';
  END IF;
  RAISE NOTICE 'OK 3h cancelled with cancelled_at';
  PERFORM pg_temp.expect('3i cancelled cannot be marked as paid',
    pg_temp.as_user(v_admin, format('SELECT public.mark_service_invoice_paid(%L)', p2)), 'fel P0002%');

  -- ── Snapshot-villkoret ────────────────────────────────────────────────────
  BEGIN
    INSERT INTO public.service_purchases (service_id, user_id, payment_status)
    VALUES (s, v_kund2, 'invoiced');
    RAISE EXCEPTION '4a invoiced without a snapshot was accepted';
  EXCEPTION WHEN check_violation THEN
    RAISE NOTICE 'OK 4a invoiced without invoice details is denied';
  END;

  -- ── profiles: column privileges ──────────────────────────────────────────
  PERFORM pg_temp.expect('5a user updates their company details',
    pg_temp.as_user(v_kund, format($q$UPDATE public.profiles SET company_name = 'Test AB', company_org_nr = '556677-8899', invoice_address = 'Gatan 1', invoice_email = 'e@test.invalid', invoice_reference = 'Anna' WHERE id = %L$q$, v_kund)), 'n=1');
  PERFORM pg_temp.expect('5b user still cannot make themselves admin',
    pg_temp.as_user(v_kund, format($q$UPDATE public.profiles SET is_admin = true WHERE id = %L$q$, v_kund)), 'fel%');
  PERFORM pg_temp.expect('5c too long a company name is denied',
    pg_temp.as_user(v_kund, format($q$UPDATE public.profiles SET company_name = repeat('x', 201) WHERE id = %L$q$, v_kund)), 'fel 23514%');

  -- ── The coupon is released on cancellation ───────────────────────────────
  INSERT INTO public.coupons (id, code, discount_type, discount_value, uses_count)
  VALUES ('c1000000-0000-4000-8000-000000000001', 'TEST102', 'percent', 10, 1);
  INSERT INTO public.service_purchases (id, service_id, user_id, payment_status, currency_paid,
    invoice_company_name, invoice_org_nr, invoice_address, invoice_email, invoice_country,
    net_amount_cents, tax_rate, tax_amount_cents, tax_name, coupon_code, discount_cents)
  VALUES ('f1000000-0000-4000-8000-000000000003', s, v_kund2, 'invoiced', 'SEK',
    'Test AB', '556677-8899', 'Gatan 1, 111 22 Stad', 'e@test.invalid', 'SE', 72000, 25, 18000, 'moms', 'TEST102', 8000);
  PERFORM pg_temp.expect('6a admin cancels a coupon order',
    pg_temp.as_user(v_admin, format('SELECT public.cancel_service_invoice(%L)', 'f1000000-0000-4000-8000-000000000003')), 'n=1');
  IF (SELECT uses_count FROM public.coupons WHERE code = 'TEST102') <> 0 THEN
    RAISE EXCEPTION '6b the coupon counter was not released';
  END IF;
  RAISE NOTICE 'OK 6b the coupon counter decreased on cancellation';

  -- ── get_admin_users shows the invoice-ordered service ─────────────────────
  IF NOT EXISTS (SELECT 1 FROM public.get_admin_users() u WHERE u.id = v_kund AND 'Testtjänst' = ANY (u.service_titles)) THEN
    RAISE EXCEPTION '7a get_admin_users is missing the invoice-ordered service';
  END IF;
  RAISE NOTICE 'OK 7a get_admin_users inkluderar invoiced/paid';

  -- ── create_service_invoice_order: atomic duplicate check and grants ────────
  PERFORM pg_temp.expect('8a user cannot call the RPC',
    pg_temp.as_user(v_kund2, format($q$SELECT public.create_service_invoice_order(%L, %L, 'SEK', 'A', '556677-8899', 'adress 1', 'a@b.test', NULL, 'SE', 80000, 25, 20000, 'moms', NULL, 0)$q$, v_kund2, s)), 'fel 42501%');
  PERFORM pg_temp.expect('8b anon cannot call the RPC',
    pg_temp.as_anon(format($q$SELECT public.create_service_invoice_order(%L, %L, 'SEK', 'A', '556677-8899', 'adress 1', 'a@b.test', NULL, 'SE', 80000, 25, 20000, 'moms', NULL, 0)$q$, v_kund2, s)), 'fel 42501%');
  PERFORM public.create_service_invoice_order(v_kund2, s, 'SEK', 'A', '556677-8899', 'adress 1', 'a@b.test', NULL, 'SE', 80000, 25, 20000, 'moms', NULL, 0);
  BEGIN
    PERFORM public.create_service_invoice_order(v_kund2, s, 'SEK', 'A', '556677-8899', 'adress 1', 'a@b.test', NULL, 'SE', 80000, 25, 20000, 'moms', NULL, 0);
    RAISE EXCEPTION '8c the second order was accepted';
  EXCEPTION WHEN SQLSTATE 'P0001' THEN
    RAISE NOTICE 'OK 8c the second order is denied (already_purchased)';
  END;
  UPDATE public.services SET allow_multiple_purchases = true WHERE id = s;
  PERFORM public.create_service_invoice_order(v_kund2, s, 'SEK', 'A', '556677-8899', 'adress 1', 'a@b.test', NULL, 'SE', 80000, 25, 20000, 'moms', NULL, 0);
  RAISE NOTICE 'OK 8d several purchases allowed when the service permits it';
END $$;

ROLLBACK;
