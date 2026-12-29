-- invoice payment for business customers (services).
-- * profiles: company details the user fills in themselves (reused on the next purchase).
-- * service_purchases: new status 'invoiced' (+ 'cancelled'), invoice details as a SNAPSHOT on the purchase row,
--   tax rate as a snapshot, invoice number/date.
-- * Status changes only happen via SECURITY DEFINER RPCs with an is_admin() guard (the admin list in the frontend).
-- Rows with 'invoiced' are only created by the edge function create-invoice-order (service_role): no
-- INSERT/UPDATE policy for users exists on service_purchases and none is added here.
-- Courses (enrollments, lesson RLS) are not touched — that is step 2.

-- ── profiles ──────────────────────────────────────────────────────────────────
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS company_name      text,
  ADD COLUMN IF NOT EXISTS company_org_nr    text,
  ADD COLUMN IF NOT EXISTS invoice_address   text,
  ADD COLUMN IF NOT EXISTS invoice_email     text,
  ADD COLUMN IF NOT EXISTS invoice_reference text;

ALTER TABLE public.profiles DROP CONSTRAINT IF EXISTS profiles_invoice_details_len_check;
ALTER TABLE public.profiles ADD CONSTRAINT profiles_invoice_details_len_check CHECK (
  char_length(company_name) <= 200
  AND char_length(company_org_nr) <= 40
  AND char_length(invoice_address) <= 500
  AND char_length(invoice_email) <= 254
  AND char_length(invoice_reference) <= 100
);

-- Plain details the user fills in themselves; none of the columns controls permissions.
GRANT UPDATE (company_name, company_org_nr, invoice_address, invoice_email, invoice_reference)
  ON public.profiles TO authenticated;

-- ── service_purchases ─────────────────────────────────────────────────────────
ALTER TABLE public.service_purchases
  ADD COLUMN IF NOT EXISTS invoice_company_name text,
  ADD COLUMN IF NOT EXISTS invoice_org_nr       text,
  ADD COLUMN IF NOT EXISTS invoice_address      text,
  ADD COLUMN IF NOT EXISTS invoice_email        text,
  ADD COLUMN IF NOT EXISTS invoice_reference    text,
  ADD COLUMN IF NOT EXISTS invoice_country      text,
  ADD COLUMN IF NOT EXISTS invoice_number       text,
  ADD COLUMN IF NOT EXISTS invoice_sent_at      date,
  ADD COLUMN IF NOT EXISTS net_amount_cents     integer,
  ADD COLUMN IF NOT EXISTS tax_rate             numeric(5,2),
  ADD COLUMN IF NOT EXISTS tax_amount_cents     integer,
  ADD COLUMN IF NOT EXISTS tax_name             text,
  ADD COLUMN IF NOT EXISTS coupon_code          text,
  ADD COLUMN IF NOT EXISTS discount_cents       integer,
  ADD COLUMN IF NOT EXISTS cancelled_at         timestamptz;

ALTER TABLE public.service_purchases DROP CONSTRAINT IF EXISTS service_purchases_payment_status_check;
ALTER TABLE public.service_purchases ADD CONSTRAINT service_purchases_payment_status_check
  CHECK (payment_status = ANY (ARRAY['pending', 'paid', 'refunded', 'invoiced', 'cancelled']));

-- A row awaiting payment by invoice must always carry its snapshot.
ALTER TABLE public.service_purchases DROP CONSTRAINT IF EXISTS service_purchases_invoice_snapshot_check;
ALTER TABLE public.service_purchases ADD CONSTRAINT service_purchases_invoice_snapshot_check CHECK (
  payment_status <> 'invoiced'
  OR (invoice_company_name IS NOT NULL AND invoice_org_nr IS NOT NULL AND invoice_address IS NOT NULL
      AND invoice_email IS NOT NULL AND net_amount_cents IS NOT NULL AND net_amount_cents > 0
      AND tax_rate IS NOT NULL AND tax_amount_cents IS NOT NULL)
);

CREATE INDEX IF NOT EXISTS service_purchases_invoiced_idx
  ON public.service_purchases (created_at DESC) WHERE payment_status = 'invoiced';

-- ── Admin RPCs for status changes (never from users) ──────────────────────────
-- Mark as invoiced: invoice number (optional) and date (default today).
CREATE OR REPLACE FUNCTION public.mark_service_invoice_sent(
  p_purchase_id uuid, p_invoice_number text DEFAULT NULL, p_sent_at date DEFAULT NULL
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;
  UPDATE public.service_purchases
     SET invoice_number  = NULLIF(btrim(p_invoice_number), ''),
         invoice_sent_at = COALESCE(p_sent_at, current_date)
   WHERE id = p_purchase_id AND payment_status = 'invoiced';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Fakturabeställningen finns inte eller är inte obetald' USING ERRCODE = 'P0002';
  END IF;
END;
$$;

-- Mark as paid: invoiced -> paid.
CREATE OR REPLACE FUNCTION public.mark_service_invoice_paid(p_purchase_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;
  UPDATE public.service_purchases
     SET payment_status    = 'paid',
         paid_at           = now(),
         amount_paid_cents = COALESCE(net_amount_cents, 0) + COALESCE(tax_amount_cents, 0)
   WHERE id = p_purchase_id AND payment_status = 'invoiced';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Fakturabeställningen finns inte eller är inte obetald' USING ERRCODE = 'P0002';
  END IF;
END;
$$;

-- Cancel: invoiced -> cancelled (the purchase then gives no access).
CREATE OR REPLACE FUNCTION public.cancel_service_invoice(p_purchase_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_code text;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;
  UPDATE public.service_purchases
     SET payment_status = 'cancelled', cancelled_at = now()
   WHERE id = p_purchase_id AND payment_status = 'invoiced'
  RETURNING coupon_code INTO v_code;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Fakturabeställningen finns inte eller är inte obetald' USING ERRCODE = 'P0002';
  END IF;
  -- The coupon the order used up is released.
  IF v_code IS NOT NULL THEN
    PERFORM public._decrement_coupon_uses(v_code);
  END IF;
END;
$$;

-- Creates the invoice order atomically (only edge function/service_role): duplicate-purchase check and
-- insert under the same advisory lock, so that two concurrent orders cannot both slip through
-- when the service does not allow several purchases. Counts paid and invoiced as already purchased.
CREATE OR REPLACE FUNCTION public.create_service_invoice_order(
  p_user uuid, p_service uuid, p_currency text,
  p_company_name text, p_org_nr text, p_address text, p_email text, p_reference text, p_country text,
  p_net_cents integer, p_tax_rate numeric, p_tax_cents integer, p_tax_name text,
  p_coupon_code text, p_discount_cents integer
) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_multi boolean;
  v_id uuid;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext(p_user::text || p_service::text));
  SELECT allow_multiple_purchases INTO v_multi FROM public.services WHERE id = p_service;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'service_not_found' USING ERRCODE = 'P0002';
  END IF;
  IF NOT COALESCE(v_multi, false) AND EXISTS (
    SELECT 1 FROM public.service_purchases
     WHERE user_id = p_user AND service_id = p_service AND payment_status IN ('paid', 'invoiced')
  ) THEN
    RAISE EXCEPTION 'already_purchased' USING ERRCODE = 'P0001';
  END IF;
  INSERT INTO public.service_purchases (
    service_id, user_id, payment_status, currency_paid,
    invoice_company_name, invoice_org_nr, invoice_address, invoice_email, invoice_reference, invoice_country,
    net_amount_cents, tax_rate, tax_amount_cents, tax_name, coupon_code, discount_cents
  ) VALUES (
    p_service, p_user, 'invoiced', p_currency,
    p_company_name, p_org_nr, p_address, p_email, p_reference, p_country,
    p_net_cents, p_tax_rate, p_tax_cents, p_tax_name, p_coupon_code, p_discount_cents
  ) RETURNING id INTO v_id;
  RETURN v_id;
END;
$$;

REVOKE ALL ON FUNCTION public.create_service_invoice_order(uuid, uuid, text, text, text, text, text, text, text, integer, numeric, integer, text, text, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_service_invoice_order(uuid, uuid, text, text, text, text, text, text, text, integer, numeric, integer, text, text, integer) TO service_role;

-- Admin list All users: service titles for invoice orders too (invoiced gives access).
-- The function is otherwise exactly as in 20261201100000 (admin guard, SECURITY DEFINER, search_path).
CREATE OR REPLACE FUNCTION "public"."get_admin_users"() RETURNS TABLE("id" "uuid", "email" "text", "name" "text", "is_admin" boolean, "created_at" timestamp with time zone, "last_sign_in_at" timestamp with time zone, "course_titles" "text"[], "service_titles" "text"[])
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
BEGIN
  IF auth.uid() IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.profiles AS _adm
    WHERE _adm.id = auth.uid() AND _adm.is_admin = true
  ) THEN
    RAISE EXCEPTION 'Atkomst nekad: admin-behorighet kravs';
  END IF;

  RETURN QUERY
  SELECT
    p.id,
    p.email,
    p.name,
    p.is_admin,
    p.created_at,
    au.last_sign_in_at,
    COALESCE(
      ARRAY_AGG(DISTINCT c.title ORDER BY c.title) FILTER (WHERE c.title IS NOT NULL),
      ARRAY[]::text[]
    ) AS course_titles,
    COALESCE(
      ARRAY_AGG(DISTINCT s.title ORDER BY s.title) FILTER (WHERE s.title IS NOT NULL AND sp.payment_status IN ('paid', 'free', 'invoiced')),
      ARRAY[]::text[]
    ) AS service_titles
  FROM public.profiles p
  LEFT JOIN auth.users au ON au.id = p.id
  LEFT JOIN public.enrollments e ON e.user_id = p.id AND e.payment_status IN ('free', 'paid')
  LEFT JOIN public.courses c ON c.id = e.course_id
  LEFT JOIN public.service_purchases sp ON sp.user_id = p.id
  LEFT JOIN public.services s ON s.id = sp.service_id
  GROUP BY p.id, p.email, p.name, p.is_admin, p.created_at, au.last_sign_in_at;
END;
$$;

REVOKE ALL ON FUNCTION "public"."get_admin_users"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."get_admin_users"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."get_admin_users"() TO "service_role";

REVOKE ALL ON FUNCTION public.mark_service_invoice_sent(uuid, text, date) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.mark_service_invoice_paid(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.cancel_service_invoice(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mark_service_invoice_sent(uuid, text, date) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.mark_service_invoice_paid(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.cancel_service_invoice(uuid) TO authenticated, service_role;

INSERT INTO public.admin_settings (key, value) VALUES ('schema_version', '20261203100000')
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
