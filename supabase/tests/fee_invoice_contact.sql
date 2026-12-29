-- SQL test for migration 20261227120000: a fee invoice loses the invoice email and the reference when the
-- instructor's account is deleted, and nothing else.
-- Runs locally with `npm run test:db` (supabase/README.md), never against production.
-- Everything happens in a transaction that is rolled back. Each check prints "OK ..." or raises.

BEGIN;

INSERT INTO auth.users (id, email, instance_id, aud, role)
SELECT ('a6460000-0000-4000-8000-00000000000' || n)::uuid, 'person' || n || '@test.invalid',
       '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated'
FROM generate_series(1, 7) n;
INSERT INTO public.profiles (id, email)
SELECT id, email FROM auth.users WHERE email LIKE 'person%@test.invalid' ON CONFLICT (id) DO NOTHING;
UPDATE public.profiles SET is_admin = true WHERE id = 'a6460000-0000-4000-8000-000000000001';

-- One fee per instructor, old enough to be billed.
INSERT INTO public.instructor_fees (instructor_id, amount_cents, currency, created_at)
SELECT ('a6460000-0000-4000-8000-00000000000' || n)::uuid, 10000, (public._instructor_billing()).currency, now() - interval '400 days'
FROM generate_series(2, 7) n;

-- 2 = paid, 3 = unpaid and not sent, 4 = unpaid and sent, 5 = cancelled, 6 = unpaid, keeps the account,
-- 7 = card payment in progress. Created through the real RPC.
CREATE TEMP TABLE t_statement ON COMMIT DROP AS
SELECT n, s.statement_id AS id
FROM generate_series(2, 7) n,
     LATERAL public.create_instructor_statement(
       ('a6460000-0000-4000-8000-00000000000' || n)::uuid, CASE WHEN n = 7 THEN 'card' ELSE 'invoice' END, 25, 'Moms',
       'Company ' || n, '556000-000' || n, 'Street ' || n, 'person' || n || '@test.invalid', 'Person ' || n) s;
CREATE FUNCTION pg_temp.st(p_n int) RETURNS uuid LANGUAGE sql AS $$ SELECT id FROM t_statement WHERE n = p_n $$;
SELECT public.attach_instructor_statement_checkout(pg_temp.st(7), 'cs_test_646', now() + interval '30 minutes');

-- as_user(user number, sql): runs as that signed-in user; returns 'n=<rows>' or the error code.
CREATE FUNCTION pg_temp.as_user(p_n int, p_sql text) RETURNS text
LANGUAGE plpgsql AS $$
DECLARE n int;
BEGIN
  PERFORM set_config('request.jwt.claims',
    format('{"sub":"a6460000-0000-4000-8000-00000000000%s","role":"authenticated"}', p_n), true);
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
  IF pg_temp.as_user(1, format('SELECT public.mark_instructor_statement_sent(%L, %L, %L)', pg_temp.st(2), '2026-1', '2026-12-01')) <> 'n=1'
     OR pg_temp.as_user(1, format('SELECT public.mark_instructor_statement_paid(%L)', pg_temp.st(2))) <> 'n=1'
     OR pg_temp.as_user(1, format('SELECT public.mark_instructor_statement_sent(%L, %L, %L)', pg_temp.st(4), '2026-2', '2026-12-02')) <> 'n=1'
     OR pg_temp.as_user(1, format('SELECT public.cancel_instructor_statement(%L)', pg_temp.st(5))) <> 'n=1'
  THEN RAISE EXCEPTION 'FAIL: setup'; END IF;
  -- Updates while the account exists (all RPCs above) leave the contact details alone.
  IF (SELECT count(*) FROM public.instructor_statements s JOIN t_statement t USING (id)
       WHERE s.invoice_email = 'person' || t.n || '@test.invalid' AND s.invoice_reference = 'Person ' || t.n) <> 5
  THEN RAISE EXCEPTION 'FAIL: contact changed while the account exists'; END IF;
  RAISE NOTICE 'OK sent, paid and cancelled fee invoices keep the contact while the account exists';
END $$;

CREATE TEMP TABLE t_before ON COMMIT DROP AS SELECT * FROM public.instructor_statements;

-- ── 1. Every way to delete an account ────────────────────────────────────────
DO $$ BEGIN
  -- Admin.
  IF pg_temp.as_user(1, $q$SELECT public.delete_user('a6460000-0000-4000-8000-000000000002')$q$) <> 'n=1'
  THEN RAISE EXCEPTION 'FAIL: delete_user'; END IF;
END $$;
-- delete-account: the RPC, then the delete the Auth server makes.
SELECT public.pseudonymize_account('a6460000-0000-4000-8000-000000000003');
DELETE FROM auth.users WHERE id = 'a6460000-0000-4000-8000-000000000003';
-- Without the RPC: delete-account goes on when pseudonymisation fails, and in the dashboard it never runs.
DELETE FROM auth.users WHERE id IN ('a6460000-0000-4000-8000-000000000004', 'a6460000-0000-4000-8000-000000000005',
                                    'a6460000-0000-4000-8000-000000000007');

DO $$
DECLARE v_text text;
BEGIN
  SELECT string_agg(to_jsonb(s)::text, ' ') INTO v_text FROM public.instructor_statements s
   WHERE id IN (pg_temp.st(2), pg_temp.st(3), pg_temp.st(4), pg_temp.st(5), pg_temp.st(7));
  IF v_text ~* '@test\.invalid|a6460000-|"Person ' THEN RAISE EXCEPTION 'FAIL: link to the person left: %', v_text; END IF;
  RAISE NOTICE 'OK no account, email or reference left, whichever way the account was deleted';

  -- Everything but the three columns is as before, on every row, and no row is gone.
  IF EXISTS (
    SELECT 1 FROM t_before b LEFT JOIN public.instructor_statements a USING (id)
     WHERE to_jsonb(a) - '{instructor_id,invoice_email,invoice_reference}'::text[]
           IS DISTINCT FROM to_jsonb(b) - '{instructor_id,invoice_email,invoice_reference}'::text[]
  ) THEN RAISE EXCEPTION 'FAIL: something else changed'; END IF;
  RAISE NOTICE 'OK company, number, address, dates, amounts, tax and status are as before';

  IF NOT EXISTS (SELECT 1 FROM public.instructor_statements
                  WHERE id = pg_temp.st(6) AND instructor_id = 'a6460000-0000-4000-8000-000000000006'
                    AND invoice_email = 'person6@test.invalid' AND invoice_reference = 'Person 6')
  THEN RAISE EXCEPTION 'FAIL: the invoice of a remaining account changed'; END IF;
  RAISE NOTICE 'OK other fee invoices untouched';
END $$;

-- ── 2. Admin still sees and handles the invoice, nobody else does ────────────
DO $$
DECLARE r record;
BEGIN
  IF pg_temp.as_user(1, $q$SELECT 1 FROM public.invoice_orders WHERE kind = 'instructor_fee' AND user_id IS NULL
                             AND invoice_email IS NULL AND invoice_company_name LIKE 'Company _'$q$) <> 'n=4'
  THEN RAISE EXCEPTION 'FAIL: invoices not listed'; END IF;
  IF pg_temp.as_user(6, 'SELECT 1 FROM public.instructor_statements') <> 'n=1'
  THEN RAISE EXCEPTION 'FAIL: another instructor sees invoices without an account'; END IF;
  IF pg_temp.as_user(1, format('SELECT public.mark_instructor_statement_sent(%L, %L, %L)', pg_temp.st(3), '2026-3', '2026-12-20')) <> 'n=1'
     OR pg_temp.as_user(1, format('SELECT public.mark_instructor_statement_paid(%L)', pg_temp.st(3))) <> 'n=1'
     OR pg_temp.as_user(1, format('SELECT public.cancel_instructor_statement(%L)', pg_temp.st(4))) <> 'n=1'
  THEN RAISE EXCEPTION 'FAIL: admin cannot handle a kept invoice'; END IF;
  SELECT * INTO r FROM public.instructor_statements WHERE id = pg_temp.st(3);
  IF r.status <> 'paid' OR r.amount_paid_cents <> r.net_amount_cents + r.tax_amount_cents OR r.invoice_number <> '2026-3'
  THEN RAISE EXCEPTION 'FAIL: paid: %', r; END IF;
  RAISE NOTICE 'OK an unpaid fee invoice of a deleted account can be sent, paid and cancelled';

  -- A card payment that arrives after the account was deleted.
  IF public.complete_instructor_statement_payment(pg_temp.st(7), 'cs_test_646',
       (SELECT net_amount_cents + tax_amount_cents FROM t_before WHERE id = pg_temp.st(7)),
       (SELECT currency FROM t_before WHERE id = pg_temp.st(7)), 'pi_test_646') <> 'paid'
  THEN RAISE EXCEPTION 'FAIL: card payment'; END IF;
  RAISE NOTICE 'OK a card payment in progress is still recorded';
END $$;

-- ── 3. The email is still required while the account exists ──────────────────
DO $$ BEGIN
  BEGIN
    UPDATE public.instructor_statements SET invoice_email = NULL WHERE id = pg_temp.st(6);
    RAISE EXCEPTION 'FAIL: fee invoice without email allowed';
  EXCEPTION WHEN check_violation THEN RAISE NOTICE 'OK the fee invoice of an account needs an email';
  END;
  IF has_function_privilege('authenticated', 'public.clear_fee_invoice_contact()', 'EXECUTE')
     OR has_function_privilege('anon', 'public.clear_fee_invoice_contact()', 'EXECUTE')
  THEN RAISE EXCEPTION 'FAIL: rights on the trigger function'; END IF;
  RAISE NOTICE 'OK no rights on the trigger function';
END $$;

ROLLBACK;
