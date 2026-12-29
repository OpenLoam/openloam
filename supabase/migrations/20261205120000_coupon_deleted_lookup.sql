-- deleted coupons (deleted_at) must never be matched.
-- The unique index idx_coupons_code_upper only applies to rows without deleted_at, so a deleted code can
-- be created again. But validate_coupon, _increment_coupon_uses and _decrement_coupon_uses did not filter
-- out deleted rows: a deleted coupon could be used, and with both a deleted and a new row
-- one of them was picked arbitrarily.
--
-- validate_coupon now also returns the coupon's id (coupon_id, last in the result), so that the checkouts increment
-- exactly the row that was validated instead of looking up by code again. The return type changes, hence
-- DROP + CREATE (CREATE OR REPLACE cannot change RETURNS TABLE). The signature (the arguments) is unchanged
-- and the privileges are recreated as in the base schema: anon, authenticated and service_role.
--
-- Known limitation: the release (_decrement_coupon_uses) still happens by code, because payments and
-- the invoice rows only store the code. If a coupon is deleted and recreated with the same code while a purchase
-- is pending, the new coupon can therefore be decremented when that purchase expires or is refunded. A proper
-- solution is coupon_id on payments and the invoice rows (separate issue).

DROP FUNCTION IF EXISTS public.validate_coupon(text, uuid, text, integer, uuid, text);

CREATE FUNCTION public.validate_coupon(
  p_code          text,
  p_course_id     uuid    DEFAULT NULL::uuid,
  p_purchase_type text    DEFAULT NULL::text,
  p_amount_cents  integer DEFAULT 0,
  p_service_id    uuid    DEFAULT NULL::uuid,
  p_customer_type text    DEFAULT 'private'::text
) RETURNS TABLE(valid boolean, discount_cents integer, final_price_cents integer, error_message text, coupon_id uuid)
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
    RETURN QUERY SELECT false, 0, p_amount_cents, 'Ogiltig kupongkod.'::text, NULL::uuid;
    RETURN;
  END IF;

  -- An inactive, not yet valid, expired or used-up code gives the same answer as
  -- an unknown code: the function is callable by anon, and different answers would reveal
  -- which codes exist (or have existed).
  IF NOT v_coupon.is_active
     OR v_coupon.valid_from > now()
     OR (v_coupon.valid_to IS NOT NULL AND v_coupon.valid_to < now())
     OR (v_coupon.max_uses IS NOT NULL AND v_coupon.uses_count >= v_coupon.max_uses) THEN
    RETURN QUERY SELECT false, 0, p_amount_cents, 'Ogiltig kupongkod.'::text, NULL::uuid;
    RETURN;
  END IF;

  -- Customer type filter
  IF v_coupon.customer_type <> 'all' AND v_coupon.customer_type <> p_customer_type THEN
    RETURN QUERY SELECT false, 0, p_amount_cents,
      CASE v_coupon.customer_type
        WHEN 'private' THEN 'Kupongkoden gäller endast för privatkunder.'
        WHEN 'company' THEN 'Kupongkoden gäller endast för företag/organisationer.'
      END::text, NULL::uuid;
    RETURN;
  END IF;

  IF p_course_id IS NOT NULL
     AND v_coupon.course_ids IS NOT NULL
     AND NOT (p_course_id = ANY(v_coupon.course_ids)) THEN
    RETURN QUERY SELECT false, 0, p_amount_cents, 'Kupongkoden gäller inte för denna kurs.'::text, NULL::uuid;
    RETURN;
  END IF;

  IF p_service_id IS NOT NULL
     AND v_coupon.service_ids IS NOT NULL
     AND NOT (p_service_id = ANY(v_coupon.service_ids)) THEN
    RETURN QUERY SELECT false, 0, p_amount_cents, 'Kupongkoden gäller inte för denna tjänst.'::text, NULL::uuid;
    RETURN;
  END IF;

  IF p_purchase_type IS NOT NULL
     AND v_coupon.purchase_types IS NOT NULL
     AND NOT (p_purchase_type = ANY(v_coupon.purchase_types)) THEN
    RETURN QUERY SELECT false, 0, p_amount_cents, 'Kupongkoden gäller inte för detta köpalternativ.'::text, NULL::uuid;
    RETURN;
  END IF;

  IF v_coupon.min_amount_cents IS NOT NULL AND p_amount_cents < v_coupon.min_amount_cents THEN
    RETURN QUERY SELECT false, 0, p_amount_cents,
      format('Kupongkoden kräver ett minimiköp på %s kr.', v_coupon.min_amount_cents / 100)::text, NULL::uuid;
    RETURN;
  END IF;

  IF v_coupon.discount_type = 'percent' THEN
    v_discount := (p_amount_cents * v_coupon.discount_value / 100);
  ELSE
    v_discount := v_coupon.discount_value;
  END IF;

  v_discount := LEAST(v_discount, p_amount_cents);

  RETURN QUERY SELECT true, v_discount, (p_amount_cents - v_discount), null::text, v_coupon.id;
END;
$$;

ALTER FUNCTION public.validate_coupon(text, uuid, text, integer, uuid, text) OWNER TO postgres;

REVOKE ALL ON FUNCTION public.validate_coupon(text, uuid, text, integer, uuid, text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.validate_coupon(text, uuid, text, integer, uuid, text) TO anon;
GRANT ALL ON FUNCTION public.validate_coupon(text, uuid, text, integer, uuid, text) TO authenticated;
GRANT ALL ON FUNCTION public.validate_coupon(text, uuid, text, integer, uuid, text) TO service_role;

-- Increment: a deleted row is never incremented (NULL ⇒ the checkout treats it as used up, like max reached).
CREATE OR REPLACE FUNCTION public._increment_coupon_uses(p_coupon_id uuid) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_new_count integer;
BEGIN
  UPDATE public.coupons
  SET uses_count = uses_count + 1
  WHERE id = p_coupon_id
    AND deleted_at IS NULL
    AND (max_uses IS NULL OR uses_count < max_uses)
  RETURNING uses_count INTO v_new_count;

  RETURN v_new_count; -- NULL if no row was updated (max reached or deleted)
END;
$$;

-- Release: only decrements the active row with the code, never a deleted row with the same code.
CREATE OR REPLACE FUNCTION public._decrement_coupon_uses(p_code text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
BEGIN
  UPDATE public.coupons
  SET uses_count = GREATEST(uses_count - 1, 0)
  WHERE upper(code) = upper(p_code)
    AND deleted_at IS NULL;
END;
$$;

-- Campaigns point to a coupon with coupon_id. A deleted coupon should not be shown on the campaign page, so
-- delete_coupon detaches it (copied with the admin check) and existing links are now cleared.
CREATE OR REPLACE FUNCTION public.delete_coupon(p_id uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = auth.uid() AND is_admin = true) THEN
    RAISE EXCEPTION 'Åtkomst nekad';
  END IF;

  UPDATE public.coupons
  SET deleted_at = now()
  WHERE id = p_id;

  UPDATE public.campaigns
  SET coupon_id = NULL
  WHERE coupon_id = p_id;
END;
$$;

UPDATE public.campaigns c
SET coupon_id = NULL
WHERE c.coupon_id IN (SELECT id FROM public.coupons WHERE deleted_at IS NOT NULL);

INSERT INTO public.admin_settings (key, value) VALUES ('schema_version', '20261205120000')
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
