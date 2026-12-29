-- #393 (participant admin stage 4, part 2): instructors pay their fees by card (Stripe Checkout).
-- Plan: docs/plan-participant-admin.md. Part 1 (20261212120000) built fees, statements and invoices.
--
-- Flow:
-- 1. create-instructor-statement (method 'card') calls create_instructor_statement with p_method 'card'.
--    The statement is created with status 'open' and its fees become 'billed', as for invoices.
-- 2. The function creates the Stripe session and stores its id, expiry and account
--    (attach_instructor_statement_checkout). If the session cannot be created, the statement is
--    released right away (release_instructor_statement).
-- 3. stripe-webhook: paid session ⇒ complete_instructor_statement_payment (status 'paid', fees 'paid');
--    expired or failed session ⇒ release_instructor_statement (status 'cancelled', fees 'pending').
--
-- An instructor has at most one live card statement. A new request while a session is live is
-- refused with hint checkout_in_progress; the edge function expires the old session first and then
-- releases its statement, so a payment can never land on a statement whose fees have moved on.
-- An open statement whose session expired more than an hour ago counts as abandoned and is
-- released by the create RPC.
--
-- Admins can no longer cancel an open card statement (only 'invoiced'): it is released automatically.
-- Card statements are not in the invoice_orders view (invoices only); they show in the Fees tab.

-- ── 1. New columns ───────────────────────────────────────────────────────────────
ALTER TABLE public.instructor_statements
  ADD COLUMN IF NOT EXISTS checkout_expires_at       timestamptz,
  ADD COLUMN IF NOT EXISTS stripe_account_id         text,
  ADD COLUMN IF NOT EXISTS stripe_payment_intent_id  text;

ALTER TABLE public.instructor_statements DROP CONSTRAINT IF EXISTS instructor_statements_stripe_account_id_check;
ALTER TABLE public.instructor_statements ADD CONSTRAINT instructor_statements_stripe_account_id_check
  CHECK (stripe_account_id IS NULL OR stripe_account_id ~ '^acct_[A-Za-z0-9]+$');

-- 'open' is only used by card payment, 'invoiced' only by invoice.
ALTER TABLE public.instructor_statements DROP CONSTRAINT IF EXISTS instructor_statements_status_method;
ALTER TABLE public.instructor_statements ADD CONSTRAINT instructor_statements_status_method
  CHECK (
    (status <> 'open' OR payment_method = 'card')
    AND (status <> 'invoiced' OR payment_method = 'invoice')
  );

CREATE UNIQUE INDEX IF NOT EXISTS instructor_statements_stripe_session_idx
  ON public.instructor_statements (stripe_session_id) WHERE stripe_session_id IS NOT NULL;

-- ── 2. Release an open card statement (internal helper) ─────────────────────────
CREATE OR REPLACE FUNCTION public._release_instructor_statement(p_statement uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  UPDATE public.instructor_statements
     SET status = 'cancelled', cancelled_at = now()
   WHERE id = p_statement AND status = 'open';
  IF NOT FOUND THEN
    RETURN false;
  END IF;
  UPDATE public.instructor_fees SET status = 'pending', statement_id = NULL WHERE statement_id = p_statement;
  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public._release_instructor_statement(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._release_instructor_statement(uuid) TO service_role;

-- ── 3. Create statement: now also by card ─────────────────────────────────────
-- Same calculation as in part 1. Card: status 'open', no invoice details.
-- Errors with hint: nothing_to_bill, not_supported, checkout_in_progress.
CREATE OR REPLACE FUNCTION public.create_instructor_statement(
  p_instructor      uuid,
  p_method          text,
  p_tax_rate        numeric,
  p_tax_name        text,
  p_company_name    text DEFAULT NULL,
  p_org_nr          text DEFAULT NULL,
  p_address         text DEFAULT NULL,
  p_email           text DEFAULT NULL,
  p_reference       text DEFAULT NULL
) RETURNS TABLE (
  statement_id uuid, fee_count integer, currency text,
  net_amount_cents integer, tax_rate numeric, tax_amount_cents integer
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_cfg    record;
  v_rate   numeric := GREATEST(COALESCE(p_tax_rate, 0), 0);
  v_ids    uuid[];
  v_sum    bigint;
  v_net    integer;
  v_tax    integer;
  v_id     uuid;
  v_old    record;
BEGIN
  IF p_method IS NULL OR p_method NOT IN ('invoice', 'card') THEN
    RAISE EXCEPTION 'Betalsättet stöds inte' USING ERRCODE = '22023', HINT = 'not_supported';
  END IF;
  IF v_rate > 100 THEN
    RAISE EXCEPTION 'Ogiltig skattesats' USING ERRCODE = '22023';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('instructor_statement:' || p_instructor::text, 0));
  SELECT * INTO v_cfg FROM public._instructor_billing();

  -- Open card statements: a live session blocks, an abandoned one is released.
  FOR v_old IN
    SELECT s.id, COALESCE(s.checkout_expires_at, s.created_at + interval '35 minutes') AS expires
      FROM public.instructor_statements s
     WHERE s.instructor_id = p_instructor AND s.status = 'open'
     FOR UPDATE
  LOOP
    IF v_old.expires + interval '1 hour' > now() THEN
      RAISE EXCEPTION 'A card payment is already in progress' USING ERRCODE = 'P0001', HINT = 'checkout_in_progress';
    END IF;
    PERFORM public._release_instructor_statement(v_old.id);
  END LOOP;

  SELECT array_agg(f.id), sum(f.amount_cents)
    INTO v_ids, v_sum
    FROM public.instructor_fees f
   WHERE f.instructor_id = p_instructor
     AND f.status = 'pending'
     AND f.currency = v_cfg.currency
     AND f.created_at <= now() - make_interval(days => v_cfg.credit_days);

  IF v_ids IS NULL OR v_sum IS NULL OR v_sum <= 0 THEN
    RAISE EXCEPTION 'Inga avgifter att summera' USING ERRCODE = 'P0001', HINT = 'nothing_to_bill';
  END IF;

  IF v_cfg.prices_include_tax THEN
    v_net := round(v_sum * 100 / (100 + v_rate));
    v_tax := v_sum - v_net;
  ELSE
    v_net := v_sum;
    v_tax := round(v_sum * v_rate / 100);
  END IF;

  IF p_method = 'card' THEN
    INSERT INTO public.instructor_statements (
      instructor_id, status, payment_method, fee_count, currency, net_amount_cents, tax_rate, tax_amount_cents, tax_name
    ) VALUES (
      p_instructor, 'open', 'card', cardinality(v_ids), v_cfg.currency, v_net, v_rate, v_tax, NULLIF(btrim(p_tax_name), '')
    ) RETURNING id INTO v_id;
  ELSE
    INSERT INTO public.instructor_statements (
      instructor_id, status, payment_method, fee_count, currency, net_amount_cents, tax_rate, tax_amount_cents,
      tax_name, invoice_company_name, invoice_org_nr, invoice_address, invoice_email, invoice_reference
    ) VALUES (
      p_instructor, 'invoiced', 'invoice', cardinality(v_ids), v_cfg.currency, v_net, v_rate, v_tax,
      NULLIF(btrim(p_tax_name), ''), p_company_name, p_org_nr, p_address, p_email, NULLIF(btrim(p_reference), '')
    ) RETURNING id INTO v_id;
  END IF;

  UPDATE public.instructor_fees SET status = 'billed', statement_id = v_id WHERE id = ANY (v_ids);

  RETURN QUERY SELECT v_id, cardinality(v_ids), v_cfg.currency, v_net, v_rate, v_tax;
END;
$$;

REVOKE ALL ON FUNCTION public.create_instructor_statement(uuid, text, numeric, text, text, text, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_instructor_statement(uuid, text, numeric, text, text, text, text, text, text) TO service_role;

-- ── 4. Attach the Stripe session to the statement ──────────────────────────────
CREATE OR REPLACE FUNCTION public.attach_instructor_statement_checkout(
  p_statement uuid, p_session text, p_expires_at timestamptz, p_account text DEFAULT NULL
) RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  UPDATE public.instructor_statements
     SET stripe_session_id = p_session, checkout_expires_at = p_expires_at, stripe_account_id = p_account
   WHERE id = p_statement AND status = 'open' AND stripe_session_id IS NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'The statement is not open' USING ERRCODE = 'P0002';
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.attach_instructor_statement_checkout(uuid, text, timestamptz, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.attach_instructor_statement_checkout(uuid, text, timestamptz, text) TO service_role;

-- ── 5. Release an open statement (edge function and webhook) ──────────────────
-- p_session set ⇒ only if the statement belongs to exactly that session (the webhook).
CREATE OR REPLACE FUNCTION public.release_instructor_statement(p_statement uuid, p_session text DEFAULT NULL)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_instructor uuid;
BEGIN
  SELECT instructor_id INTO v_instructor FROM public.instructor_statements WHERE id = p_statement;
  IF NOT FOUND THEN
    RETURN false;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('instructor_statement:' || v_instructor::text, 0));
  IF p_session IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.instructor_statements WHERE id = p_statement AND stripe_session_id = p_session
  ) THEN
    RETURN false;
  END IF;
  RETURN public._release_instructor_statement(p_statement);
END;
$$;

REVOKE ALL ON FUNCTION public.release_instructor_statement(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.release_instructor_statement(uuid, text) TO service_role;

-- ── 6. Paid session (stripe-webhook only) ──────────────────────────────────
-- Outcomes: paid, already_paid, not_found (wrong id or another session), not_open (released or cancelled).
-- An amount other than the statement's gives a WARNING, but the statement is still paid (the money is in).
CREATE OR REPLACE FUNCTION public.complete_instructor_statement_payment(
  p_statement uuid, p_session text, p_amount_cents integer, p_currency text, p_payment_intent text DEFAULT NULL
) RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_st record;
BEGIN
  SELECT * INTO v_st FROM public.instructor_statements
   WHERE id = p_statement AND stripe_session_id = p_session
   FOR UPDATE;
  IF NOT FOUND THEN
    RETURN 'not_found';
  END IF;
  IF v_st.status = 'paid' THEN
    RETURN 'already_paid';
  END IF;
  IF v_st.status <> 'open' THEN
    RAISE WARNING 'instructor_statement %: payment for statement with status %', p_statement, v_st.status;
    RETURN 'not_open';
  END IF;
  IF p_amount_cents IS DISTINCT FROM v_st.net_amount_cents + v_st.tax_amount_cents
     OR upper(p_currency) IS DISTINCT FROM v_st.currency THEN
    RAISE WARNING 'instructor_statement %: paid % %, expected % %', p_statement,
      p_amount_cents, upper(p_currency), v_st.net_amount_cents + v_st.tax_amount_cents, v_st.currency;
  END IF;

  UPDATE public.instructor_statements
     SET status = 'paid', paid_at = now(), amount_paid_cents = p_amount_cents,
         stripe_payment_intent_id = p_payment_intent
   WHERE id = p_statement;
  UPDATE public.instructor_fees SET status = 'paid' WHERE statement_id = p_statement;
  RETURN 'paid';
END;
$$;

REVOKE ALL ON FUNCTION public.complete_instructor_statement_payment(uuid, text, integer, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.complete_instructor_statement_payment(uuid, text, integer, text, text) TO service_role;

-- ── 7. Admins only cancel invoiced statements ──────────────────────────
CREATE OR REPLACE FUNCTION public.cancel_instructor_statement(p_statement_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;
  UPDATE public.instructor_statements
     SET status = 'cancelled', cancelled_at = now()
   WHERE id = p_statement_id AND status = 'invoiced';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Summeringen finns inte eller är inte obetald' USING ERRCODE = 'P0002';
  END IF;
  UPDATE public.instructor_fees SET status = 'pending', statement_id = NULL WHERE statement_id = p_statement_id;
END;
$$;

REVOKE ALL ON FUNCTION public.cancel_instructor_statement(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cancel_instructor_statement(uuid) TO authenticated, service_role;

INSERT INTO public.admin_settings (key, value) VALUES ('schema_version', '20261212130000')
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
