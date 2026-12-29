-- purchases store the coupon's id (coupon_id), and the release (the decrement when a purchase expires,
-- fails, is refunded or cancelled) happens by id instead of by code.
--
-- After #254 a deleted and a new coupon can have the same code. Releasing by code could then decrement the wrong
-- coupon. Now the purchase points to exactly the row that was incremented. Rows without an id (purchases from before this
-- migration) fall back to the code, as before; no backfill, since an old code cannot unambiguously
-- be tied to a row.
--
-- The column is pure bookkeeping: no RLS/GRANT change is needed. The tables' existing policies and
-- table privileges apply to the whole row, and no new table is added (public-tables.txt and
-- audit-baseline.tsv unchanged). Users cannot write to payments/service_purchases/
-- enrollment_invoices (only service_role and the SECURITY DEFINER functions).
--
-- ON DELETE SET NULL: coupons are soft-deleted (deleted_at), so the pointer normally remains and
-- the release hits the right row even after deletion. A hard delete gives NULL and thus the code fallback.

ALTER TABLE public.payments            ADD COLUMN IF NOT EXISTS coupon_id uuid REFERENCES public.coupons(id) ON DELETE SET NULL;
ALTER TABLE public.service_purchases   ADD COLUMN IF NOT EXISTS coupon_id uuid REFERENCES public.coupons(id) ON DELETE SET NULL;
ALTER TABLE public.enrollment_invoices ADD COLUMN IF NOT EXISTS coupon_id uuid REFERENCES public.coupons(id) ON DELETE SET NULL;

-- Without an index ON DELETE SET NULL does a full table scan per deleted coupon.
CREATE INDEX IF NOT EXISTS idx_payments_coupon_id            ON public.payments (coupon_id)            WHERE coupon_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_service_purchases_coupon_id   ON public.service_purchases (coupon_id)   WHERE coupon_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_enrollment_invoices_coupon_id ON public.enrollment_invoices (coupon_id) WHERE coupon_id IS NOT NULL;

-- Release by id: decrements exactly the row that was incremented (even if it was later soft-deleted, so that
-- the bookkeeping adds up). Never below 0. Only service_role (edge functions) and the SECURITY DEFINER
-- functions below; the same privileges as _decrement_coupon_uses.
CREATE OR REPLACE FUNCTION public._decrement_coupon_uses_by_id(p_coupon_id uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
BEGIN
  UPDATE public.coupons
  SET uses_count = GREATEST(uses_count - 1, 0)
  WHERE id = p_coupon_id;
END;
$$;

ALTER FUNCTION public._decrement_coupon_uses_by_id(uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION public._decrement_coupon_uses_by_id(uuid) FROM PUBLIC, anon, authenticated;
GRANT ALL ON FUNCTION public._decrement_coupon_uses_by_id(uuid) TO service_role;

-- Cancel service invoice: copied from 20261203100000 (admin guard, SECURITY DEFINER, search_path),
-- but releases the coupon by id when the row has one, otherwise by code.
CREATE OR REPLACE FUNCTION public.cancel_service_invoice(p_purchase_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_code text;
  v_coupon_id uuid;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;
  UPDATE public.service_purchases
     SET payment_status = 'cancelled', cancelled_at = now()
   WHERE id = p_purchase_id AND payment_status = 'invoiced'
  RETURNING coupon_code, coupon_id INTO v_code, v_coupon_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Fakturabeställningen finns inte eller är inte obetald' USING ERRCODE = 'P0002';
  END IF;
  -- The coupon the order used up is released.
  IF v_coupon_id IS NOT NULL THEN
    PERFORM public._decrement_coupon_uses_by_id(v_coupon_id);
  ELSIF v_code IS NOT NULL THEN
    PERFORM public._decrement_coupon_uses(v_code);
  END IF;
END;
$$;

-- Cancel course invoice: copied from 20261204100000 (admin guard, SECURITY DEFINER, search_path).
CREATE OR REPLACE FUNCTION public.cancel_course_invoice(p_enrollment_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_code text;
  v_coupon_id uuid;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;
  UPDATE public.enrollments e
     SET payment_status = 'cancelled', removed_at = NULL, removed_by = NULL, status_before_removal = NULL,
         seat_reserved_until = NULL
   WHERE e.id = p_enrollment_id
     AND (e.payment_status = 'invoiced' OR (e.payment_status = 'removed' AND e.status_before_removal = 'invoiced'));
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Fakturabeställningen finns inte eller är inte obetald' USING ERRCODE = 'P0002';
  END IF;
  UPDATE public.enrollment_invoices SET cancelled_at = now()
   WHERE enrollment_id = p_enrollment_id
  RETURNING coupon_code, coupon_id INTO v_code, v_coupon_id;
  -- The coupon the order used up is released.
  IF v_coupon_id IS NOT NULL THEN
    PERFORM public._decrement_coupon_uses_by_id(v_coupon_id);
  ELSIF v_code IS NOT NULL THEN
    PERFORM public._decrement_coupon_uses(v_code);
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.cancel_service_invoice(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.cancel_course_invoice(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cancel_service_invoice(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.cancel_course_invoice(uuid) TO authenticated, service_role;

-- New course invoice order on a reused enrollment: the row in enrollment_invoices is upserted (PK enrollment_id)
-- and must reset coupon_id, otherwise it inherits the previous order's coupon and the next cancellation
-- decrements the wrong coupon. Copied exactly from 20261204100000; the only change is coupon_id = NULL.
CREATE OR REPLACE FUNCTION public.create_course_invoice_order(
  p_user uuid, p_course uuid, p_cohort uuid, p_purchase_type text, p_currency text,
  p_company_name text, p_org_nr text, p_address text, p_email text, p_reference text, p_country text,
  p_net_cents integer, p_tax_rate numeric, p_tax_cents integer, p_tax_name text,
  p_coupon_code text, p_discount_cents integer
) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_existing uuid;
  v_status   text;
  v_max      integer;
  v_course   uuid;
  v_found    boolean;
  v_id       uuid;
BEGIN
  IF p_purchase_type NOT IN ('course', 'bundle') THEN
    RAISE EXCEPTION 'Ogiltig köptyp.' USING ERRCODE = 'P0001', HINT = 'invalid_purchase_type';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext(p_user::text || p_course::text));

  -- Lock order as in reserve_cohort_seat: the enrollment row first, then the cohort.
  SELECT e.id, e.payment_status INTO v_existing, v_status
  FROM public.enrollments e WHERE e.user_id = p_user AND e.course_id = p_course
  FOR UPDATE;

  IF v_status IN ('free', 'paid', 'invoiced') THEN
    RAISE EXCEPTION 'Du är redan inskriven i denna kurs.' USING ERRCODE = 'P0001', HINT = 'already_enrolled';
  END IF;
  IF v_status = 'removed' THEN
    RAISE EXCEPTION 'Åtkomsten har tagits bort.' USING ERRCODE = 'P0001', HINT = 'enrollment_removed';
  END IF;
  -- A card purchase is in progress (live seat reservation): the invoice purchase is denied so the customer does not pay twice.
  IF v_status = 'pending' AND EXISTS (
    SELECT 1 FROM public.enrollments e WHERE e.id = v_existing AND e.seat_reserved_until > now()
  ) THEN
    RAISE EXCEPTION 'Ett kortköp pågår.' USING ERRCODE = 'P0001', HINT = 'checkout_in_progress';
  END IF;

  SELECT ch.max_participants, ch.course_id, true INTO v_max, v_course, v_found
  FROM public.cohorts ch WHERE ch.id = p_cohort
  FOR UPDATE;
  IF v_found IS NOT TRUE OR v_course IS DISTINCT FROM p_course THEN
    RAISE EXCEPTION 'Omgången hör inte till kursen.' USING ERRCODE = 'P0001', HINT = 'cohort_mismatch';
  END IF;

  IF v_max IS NOT NULL AND public._cohort_seats_taken(p_cohort, v_existing) >= v_max THEN
    RAISE EXCEPTION 'Omgången är fullbokad.' USING ERRCODE = 'P0001', HINT = 'cohort_full';
  END IF;

  IF v_existing IS NOT NULL THEN
    UPDATE public.enrollments
       SET payment_status = 'invoiced', purchase_type = p_purchase_type, cohort_id = p_cohort,
           currency_paid = p_currency, amount_paid_cents = 0, paid_at = NULL,
           stripe_session_id = NULL, stripe_payment_intent_id = NULL,
           seat_reserved_until = NULL, enrolled_at = now()
     WHERE id = v_existing;
    v_id := v_existing;
  ELSE
    INSERT INTO public.enrollments (user_id, course_id, cohort_id, payment_status, purchase_type, currency_paid)
    VALUES (p_user, p_course, p_cohort, 'invoiced', p_purchase_type, p_currency)
    RETURNING id INTO v_id;
  END IF;

  INSERT INTO public.enrollment_invoices (
    enrollment_id, invoice_company_name, invoice_org_nr, invoice_address, invoice_email, invoice_reference,
    invoice_country, net_amount_cents, tax_rate, tax_amount_cents, tax_name, coupon_code, discount_cents
  ) VALUES (
    v_id, p_company_name, p_org_nr, p_address, p_email, p_reference,
    p_country, p_net_cents, p_tax_rate, p_tax_cents, p_tax_name, p_coupon_code, p_discount_cents
  )
  ON CONFLICT (enrollment_id) DO UPDATE SET
    created_at = now(),
    invoice_company_name = EXCLUDED.invoice_company_name, invoice_org_nr = EXCLUDED.invoice_org_nr,
    invoice_address = EXCLUDED.invoice_address, invoice_email = EXCLUDED.invoice_email,
    invoice_reference = EXCLUDED.invoice_reference, invoice_country = EXCLUDED.invoice_country,
    invoice_number = NULL, invoice_sent_at = NULL, cancelled_at = NULL,
    net_amount_cents = EXCLUDED.net_amount_cents, tax_rate = EXCLUDED.tax_rate,
    tax_amount_cents = EXCLUDED.tax_amount_cents, tax_name = EXCLUDED.tax_name,
    coupon_code = EXCLUDED.coupon_code, discount_cents = EXCLUDED.discount_cents,
    coupon_id = NULL;

  RETURN v_id;
END;
$$;

REVOKE ALL ON FUNCTION public.create_course_invoice_order(uuid, uuid, uuid, text, text, text, text, text, text, text, text, integer, numeric, integer, text, text, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_course_invoice_order(uuid, uuid, uuid, text, text, text, text, text, text, text, text, integer, numeric, integer, text, text, integer) TO service_role;

INSERT INTO public.admin_settings (key, value) VALUES ('schema_version', '20261207120000')
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
