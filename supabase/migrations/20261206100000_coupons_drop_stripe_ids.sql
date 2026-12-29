-- Coupons: remove the unused columns stripe_coupon_id/stripe_promo_id (#245).
-- Coupons are counted by the platform itself; Stripe objects are never created for them.

-- get_admin_coupons was used by nothing (the coupons tab reads the table directly) and
-- returns the columns, so it is dropped entirely instead of being rebuilt.
DROP FUNCTION IF EXISTS public.get_admin_coupons();

ALTER TABLE public.coupons
  DROP COLUMN IF EXISTS stripe_coupon_id,
  DROP COLUMN IF EXISTS stripe_promo_id;

INSERT INTO public.admin_settings (key, value) VALUES ('schema_version', '20261206100000')
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
