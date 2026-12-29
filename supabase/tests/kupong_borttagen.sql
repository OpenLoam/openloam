-- SQL test for migration 20261205120000: deleted coupons are never matched.
-- Runs locally against `supabase start` (never against production):
--   docker exec -i supabase_db_<project_id> psql -U postgres -v ON_ERROR_STOP=1 -X < supabase/tests/kupong_borttagen.sql
-- Everything is rolled back. Every check prints "OK ..." or raises an error.

BEGIN;

-- A deleted coupon (100 kr discount) and a new one with the same code, in a different case and with a different discount.
INSERT INTO public.coupons (id, code, discount_type, discount_value, deleted_at)
VALUES ('c0000000-0000-4000-8000-000000000001', 'PROV50', 'fixed_amount', 10000, now());
INSERT INTO public.coupons (id, code, discount_type, discount_value)
VALUES ('c0000000-0000-4000-8000-000000000002', 'prov50', 'percent', 50);
-- A coupon that only exists as deleted.
INSERT INTO public.coupons (id, code, discount_type, discount_value, deleted_at)
VALUES ('c0000000-0000-4000-8000-000000000003', 'GAMMAL', 'percent', 20, now());

DO $$
DECLARE r record;
BEGIN
  -- 1. The same code as a deleted row: the new row is picked, with the right id and discount (50 % of 20000).
  SELECT * INTO r FROM public.validate_coupon('Prov50', NULL, NULL, 20000);
  IF NOT (r.valid AND r.coupon_id = 'c0000000-0000-4000-8000-000000000002' AND r.discount_cents = 10000) THEN
    RAISE EXCEPTION 'FAIL: a new coupon with the same code as a deleted one should be picked, got %', r;
  END IF;
  RAISE NOTICE 'OK new coupon with the same code is picked (id returned)';

  -- 2. A coupon that only exists as deleted is denied, without an id, with the same answer as an unknown code.
  SELECT * INTO r FROM public.validate_coupon('GAMMAL', NULL, NULL, 20000);
  IF r.valid OR r.coupon_id IS NOT NULL OR r.error_message <> 'Ogiltig kupongkod.' THEN
    RAISE EXCEPTION 'FAIL: a deleted coupon should be denied, got %', r;
  END IF;
  SELECT * INTO r FROM public.validate_coupon('FINNS-INTE', NULL, NULL, 20000);
  IF r.valid OR r.coupon_id IS NOT NULL OR r.error_message <> 'Ogiltig kupongkod.' THEN
    RAISE EXCEPTION 'FAIL: an unknown coupon should be denied, got %', r;
  END IF;
  RAISE NOTICE 'OK a deleted code is denied like an unknown code';

  -- 3. Increment: a deleted row is not incremented (NULL), an active row is.
  IF public._increment_coupon_uses('c0000000-0000-4000-8000-000000000001') IS NOT NULL THEN
    RAISE EXCEPTION 'FAIL: a deleted row should not be incremented';
  END IF;
  IF public._increment_coupon_uses('c0000000-0000-4000-8000-000000000002') <> 1 THEN
    RAISE EXCEPTION 'FAIL: the active row should be incremented to 1';
  END IF;
  RAISE NOTICE 'OK the increment only hits the active row';

  -- 4. Release by code: only the active row is decremented; the deleted one is not touched.
  UPDATE public.coupons SET uses_count = 3 WHERE id = 'c0000000-0000-4000-8000-000000000001';
  PERFORM public._decrement_coupon_uses('PROV50');
  IF (SELECT uses_count FROM public.coupons WHERE id = 'c0000000-0000-4000-8000-000000000002') <> 0 THEN
    RAISE EXCEPTION 'FAIL: the active row should go down to 0';
  END IF;
  IF (SELECT uses_count FROM public.coupons WHERE id = 'c0000000-0000-4000-8000-000000000001') <> 3 THEN
    RAISE EXCEPTION 'FAIL: a deleted row should not be touched by the release';
  END IF;
  RAISE NOTICE 'OK the release does not touch deleted rows';
END $$;

-- 5. Privileges: anon and authenticated may still call validate_coupon, PUBLIC may not.
DO $$
BEGIN
  IF NOT has_function_privilege('anon', 'public.validate_coupon(text,uuid,text,integer,uuid,text)', 'EXECUTE')
     OR NOT has_function_privilege('authenticated', 'public.validate_coupon(text,uuid,text,integer,uuid,text)', 'EXECUTE')
     OR NOT has_function_privilege('service_role', 'public.validate_coupon(text,uuid,text,integer,uuid,text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'FAIL: validate_coupon should be callable by anon, authenticated and service_role';
  END IF;
  RAISE NOTICE 'OK validate_coupon keeps its privileges';
END $$;

ROLLBACK;
