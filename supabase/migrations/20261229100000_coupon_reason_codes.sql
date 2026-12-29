-- validate_coupon also answers with a code for the reason a coupon is refused, so that the pages can
-- show it in the visitor's language.
--
-- Two columns are added last in the result: error_code (null when the coupon is valid) and min_amount_cents
-- (only with 'coupon_min_amount', so that the page can write the amount). error_message keeps the Swedish
-- text for tabs that were opened before the code existed. The codes are the same as in
-- supabase/functions/_shared/couponReason.ts and src/lib/functionError.ts (tested in src/test/couponReasons.test.ts).
--
-- The return type changes, hence DROP + CREATE. The rest is copied unchanged from 20261205120000: the arguments,
-- search_path, the checks and the privileges (anon, authenticated and service_role; not PUBLIC). An inactive,
-- not yet valid, expired or used-up code still gives the same answer as an unknown one, also in the code.

DROP FUNCTION IF EXISTS public.validate_coupon(text, uuid, text, integer, uuid, text);

CREATE FUNCTION public.validate_coupon(
  p_code          text,
  p_course_id     uuid    DEFAULT NULL::uuid,
  p_purchase_type text    DEFAULT NULL::text,
  p_amount_cents  integer DEFAULT 0,
  p_service_id    uuid    DEFAULT NULL::uuid,
  p_customer_type text    DEFAULT 'private'::text
) RETURNS TABLE(valid boolean, discount_cents integer, final_price_cents integer, error_message text, coupon_id uuid, error_code text, min_amount_cents integer)
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_coupon   coupons%ROWTYPE;
  v_discount integer := 0;
BEGIN
  -- Deleted rows (deleted_at) are never matched; the unique index gives at most one active row per code.
  SELECT * INTO v_coupon
  FROM public.coupons
  WHERE upper(code) = upper(p_code)
    AND deleted_at IS NULL
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN QUERY SELECT false, 0, p_amount_cents, 'Ogiltig kupongkod.'::text, NULL::uuid, 'coupon_invalid'::text, NULL::integer;
    RETURN;
  END IF;

  -- An inactive, not yet valid, expired or used-up code gives the same answer as
  -- an unknown code: the function is callable by anon, and different answers would reveal
  -- which codes exist (or have existed).
  IF NOT v_coupon.is_active
     OR v_coupon.valid_from > now()
     OR (v_coupon.valid_to IS NOT NULL AND v_coupon.valid_to < now())
     OR (v_coupon.max_uses IS NOT NULL AND v_coupon.uses_count >= v_coupon.max_uses) THEN
    RETURN QUERY SELECT false, 0, p_amount_cents, 'Ogiltig kupongkod.'::text, NULL::uuid, 'coupon_invalid'::text, NULL::integer;
    RETURN;
  END IF;

  -- Customer type filter
  IF v_coupon.customer_type <> 'all' AND v_coupon.customer_type <> p_customer_type THEN
    RETURN QUERY SELECT false, 0, p_amount_cents,
      CASE v_coupon.customer_type
        WHEN 'private' THEN 'Kupongkoden gäller endast för privatkunder.'
        WHEN 'company' THEN 'Kupongkoden gäller endast för företag/organisationer.'
      END::text, NULL::uuid,
      CASE v_coupon.customer_type
        WHEN 'private' THEN 'coupon_private_only'
        WHEN 'company' THEN 'coupon_company_only'
      END::text, NULL::integer;
    RETURN;
  END IF;

  IF p_course_id IS NOT NULL
     AND v_coupon.course_ids IS NOT NULL
     AND NOT (p_course_id = ANY(v_coupon.course_ids)) THEN
    RETURN QUERY SELECT false, 0, p_amount_cents, 'Kupongkoden gäller inte för denna kurs.'::text, NULL::uuid, 'coupon_wrong_course'::text, NULL::integer;
    RETURN;
  END IF;

  IF p_service_id IS NOT NULL
     AND v_coupon.service_ids IS NOT NULL
     AND NOT (p_service_id = ANY(v_coupon.service_ids)) THEN
    RETURN QUERY SELECT false, 0, p_amount_cents, 'Kupongkoden gäller inte för denna tjänst.'::text, NULL::uuid, 'coupon_wrong_service'::text, NULL::integer;
    RETURN;
  END IF;

  IF p_purchase_type IS NOT NULL
     AND v_coupon.purchase_types IS NOT NULL
     AND NOT (p_purchase_type = ANY(v_coupon.purchase_types)) THEN
    RETURN QUERY SELECT false, 0, p_amount_cents, 'Kupongkoden gäller inte för detta köpalternativ.'::text, NULL::uuid, 'coupon_wrong_purchase_type'::text, NULL::integer;
    RETURN;
  END IF;

  IF v_coupon.min_amount_cents IS NOT NULL AND p_amount_cents < v_coupon.min_amount_cents THEN
    RETURN QUERY SELECT false, 0, p_amount_cents,
      format('Kupongkoden kräver ett minimiköp på %s kr.', v_coupon.min_amount_cents / 100)::text, NULL::uuid,
      'coupon_min_amount'::text, v_coupon.min_amount_cents;
    RETURN;
  END IF;

  IF v_coupon.discount_type = 'percent' THEN
    v_discount := (p_amount_cents * v_coupon.discount_value / 100);
  ELSE
    v_discount := v_coupon.discount_value;
  END IF;

  v_discount := LEAST(v_discount, p_amount_cents);

  RETURN QUERY SELECT true, v_discount, (p_amount_cents - v_discount), null::text, v_coupon.id, NULL::text, NULL::integer;
END;
$$;

ALTER FUNCTION public.validate_coupon(text, uuid, text, integer, uuid, text) OWNER TO postgres;

REVOKE ALL ON FUNCTION public.validate_coupon(text, uuid, text, integer, uuid, text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.validate_coupon(text, uuid, text, integer, uuid, text) TO anon;
GRANT ALL ON FUNCTION public.validate_coupon(text, uuid, text, integer, uuid, text) TO authenticated;
GRANT ALL ON FUNCTION public.validate_coupon(text, uuid, text, integer, uuid, text) TO service_role;

INSERT INTO public.admin_settings (key, value) VALUES ('schema_version', '20261229100000')
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
