-- SQL test for migration 20261226120000: a service invoice loses the invoice email and the reference when
-- the buyer's account is deleted, and nothing else.
-- Runs locally with `npm run test:db` (supabase/README.md), never against production.
-- Everything happens in a transaction that is rolled back. Each check prints "OK ..." or raises.

BEGIN;

INSERT INTO auth.users (id, email, instance_id, aud, role)
SELECT ('a0000000-0000-4000-8000-00000000000' || n)::uuid, 'person' || n || '@test.invalid',
       '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated'
FROM generate_series(1, 7) n;
INSERT INTO public.profiles (id, email)
SELECT id, email FROM auth.users WHERE email LIKE 'person%@test.invalid' ON CONFLICT (id) DO NOTHING;
UPDATE public.profiles SET is_admin = true WHERE id = 'a0000000-0000-4000-8000-000000000001';

INSERT INTO public.services (id, title, slug) VALUES
  ('50000000-0000-4000-8000-00000000000a', 'Service A', 'test-contact-a');

-- 2 = paid, 3 = unpaid and not sent, 4 = unpaid and sent, 5 = cancelled, 6 = unpaid, keeps the account.
-- Created through the real RPC.
CREATE TEMP TABLE t_order ON COMMIT DROP AS
SELECT n, public.create_service_invoice_order(
    ('a0000000-0000-4000-8000-00000000000' || n)::uuid, '50000000-0000-4000-8000-00000000000a', 'EUR',
    'Company ' || n, '556000-000' || n, 'Street ' || n, 'person' || n || '@test.invalid', 'Person ' || n, 'SE',
    80000, 25, 20000, 'Moms', NULL, 0) AS id
FROM generate_series(2, 6) n;
CREATE FUNCTION pg_temp.ord(p_n int) RETURNS uuid LANGUAGE sql AS $$ SELECT id FROM t_order WHERE n = p_n $$;

-- as_admin(sql): runs as the signed-in admin; returns 'n=<rows>' or the error code.
CREATE FUNCTION pg_temp.as_admin(p_sql text) RETURNS text
LANGUAGE plpgsql AS $$
DECLARE n int;
BEGIN
  PERFORM set_config('request.jwt.claims', '{"sub":"a0000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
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

DO $$ BEGIN
  IF pg_temp.as_admin(format('SELECT public.mark_service_invoice_sent(%L, %L, %L)', pg_temp.ord(2), '2026-1', '2026-12-01')) <> 'n=1'
     OR pg_temp.as_admin(format('SELECT public.mark_service_invoice_paid(%L)', pg_temp.ord(2))) <> 'n=1'
     OR pg_temp.as_admin(format('SELECT public.mark_service_invoice_sent(%L, %L, %L)', pg_temp.ord(4), '2026-2', '2026-12-02')) <> 'n=1'
     OR pg_temp.as_admin(format('SELECT public.cancel_service_invoice(%L)', pg_temp.ord(5))) <> 'n=1'
  THEN RAISE EXCEPTION 'FAIL: setup'; END IF;
  -- Updates while the account exists (all RPCs above) leave the contact details alone.
  IF (SELECT count(*) FROM public.service_purchases sp JOIN t_order o USING (id)
       WHERE sp.invoice_email = 'person' || o.n || '@test.invalid' AND sp.invoice_reference = 'Person ' || o.n) <> 5
  THEN RAISE EXCEPTION 'FAIL: contact changed while the account exists'; END IF;
  RAISE NOTICE 'OK sent, paid and cancelled invoices keep the contact while the account exists';
END $$;

-- A card purchase has no invoice details and is only unlinked.
INSERT INTO public.service_purchases (id, user_id, service_id, payment_status, amount_paid_cents, stripe_session_id) VALUES
  ('e0000000-0000-4000-8000-000000000007', 'a0000000-0000-4000-8000-000000000007', '50000000-0000-4000-8000-00000000000a',
   'paid', 5000, 'cs_test_contact');

CREATE TEMP TABLE t_before ON COMMIT DROP AS SELECT * FROM public.service_purchases;

-- ── 1. Every way to delete an account ────────────────────────────────────────
DO $$ BEGIN
  -- Admin.
  IF pg_temp.as_admin($q$SELECT public.delete_user('a0000000-0000-4000-8000-000000000002')$q$) <> 'n=1'
  THEN RAISE EXCEPTION 'FAIL: delete_user'; END IF;
END $$;
-- delete-account: the RPC, then the delete the Auth server makes.
SELECT public.pseudonymize_account('a0000000-0000-4000-8000-000000000003');
DELETE FROM auth.users WHERE id = 'a0000000-0000-4000-8000-000000000003';
-- Without the RPC: delete-account goes on when pseudonymisation fails, and in the dashboard it never runs.
DELETE FROM auth.users WHERE id IN ('a0000000-0000-4000-8000-000000000004', 'a0000000-0000-4000-8000-000000000005',
                                    'a0000000-0000-4000-8000-000000000007');

DO $$
DECLARE v_text text;
BEGIN
  SELECT string_agg(to_jsonb(sp)::text, ' ') INTO v_text FROM public.service_purchases sp
   WHERE id IN (pg_temp.ord(2), pg_temp.ord(3), pg_temp.ord(4), pg_temp.ord(5));
  IF v_text ~* '@test\.invalid|a0000000-|"Person ' THEN RAISE EXCEPTION 'FAIL: link to the person left: %', v_text; END IF;
  RAISE NOTICE 'OK no account, email or reference left, whichever way the account was deleted';

  -- Everything but the three columns is as before, on every row, and no row is gone.
  IF EXISTS (
    SELECT 1 FROM t_before b LEFT JOIN public.service_purchases a USING (id)
     WHERE to_jsonb(a) - '{user_id,invoice_email,invoice_reference}'::text[]
           IS DISTINCT FROM to_jsonb(b) - '{user_id,invoice_email,invoice_reference}'::text[]
  ) THEN RAISE EXCEPTION 'FAIL: something else changed'; END IF;
  RAISE NOTICE 'OK company, number, address, dates, amounts, tax and status are as before';

  IF NOT EXISTS (SELECT 1 FROM public.service_purchases
                  WHERE id = pg_temp.ord(6) AND user_id = 'a0000000-0000-4000-8000-000000000006'
                    AND invoice_email = 'person6@test.invalid' AND invoice_reference = 'Person 6')
  THEN RAISE EXCEPTION 'FAIL: the invoice of a remaining account changed'; END IF;
  RAISE NOTICE 'OK other invoices untouched';
END $$;

-- ── 2. Admin still sees and handles the invoice ──────────────────────────────
DO $$
DECLARE r record;
BEGIN
  IF pg_temp.as_admin($q$SELECT 1 FROM public.invoice_orders WHERE kind = 'service' AND user_id IS NULL
                          AND invoice_email IS NULL AND item_title = 'Service A'$q$) <> 'n=4'
  THEN RAISE EXCEPTION 'FAIL: invoices not listed'; END IF;
  IF pg_temp.as_admin(format('SELECT public.mark_service_invoice_sent(%L, %L, %L)', pg_temp.ord(3), '2026-3', '2026-12-20')) <> 'n=1'
     OR pg_temp.as_admin(format('SELECT public.mark_service_invoice_paid(%L)', pg_temp.ord(3))) <> 'n=1'
     OR pg_temp.as_admin(format('SELECT public.cancel_service_invoice(%L)', pg_temp.ord(4))) <> 'n=1'
  THEN RAISE EXCEPTION 'FAIL: admin cannot handle a kept invoice'; END IF;
  SELECT * INTO r FROM public.service_purchases WHERE id = pg_temp.ord(3);
  IF r.payment_status <> 'paid' OR r.amount_paid_cents <> 100000 OR r.invoice_number <> '2026-3'
  THEN RAISE EXCEPTION 'FAIL: paid: %', r; END IF;
  RAISE NOTICE 'OK an unpaid invoice of a deleted account can be sent, paid and cancelled';
END $$;

-- ── 3. The email is still required while the account exists ──────────────────
DO $$ BEGIN
  BEGIN
    UPDATE public.service_purchases SET invoice_email = NULL WHERE id = pg_temp.ord(6);
    RAISE EXCEPTION 'FAIL: unpaid invoice without email allowed';
  EXCEPTION WHEN check_violation THEN RAISE NOTICE 'OK unpaid invoice of an account needs an email';
  END;
  IF has_function_privilege('authenticated', 'public.clear_service_invoice_contact()', 'EXECUTE')
     OR has_function_privilege('anon', 'public.clear_service_invoice_contact()', 'EXECUTE')
  THEN RAISE EXCEPTION 'FAIL: rights on the trigger function'; END IF;
  RAISE NOTICE 'OK no rights on the trigger function';
END $$;

ROLLBACK;
