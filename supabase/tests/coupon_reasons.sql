-- SQL test for migration 20261229100000: validate_coupon gives a code for each reason, beside the Swedish text.
-- Runs locally only (never against production): npm run test:db -- --container supabase_db_<id> coupon_reasons
-- Everything is rolled back. Every check prints "OK ..." or raises an error.

BEGIN;

INSERT INTO public.coupons (code, discount_type, discount_value, customer_type, is_active, valid_from, valid_to, max_uses, uses_count, course_ids, service_ids, purchase_types, min_amount_cents) VALUES
  ('R-OK',       'percent', 10, 'all',     true,  now() - interval '1 day', NULL, NULL, 0, NULL, NULL, NULL, NULL),
  ('R-INACTIVE', 'percent', 10, 'all',     false, now() - interval '1 day', NULL, NULL, 0, NULL, NULL, NULL, NULL),
  ('R-FUTURE',   'percent', 10, 'all',     true,  now() + interval '1 day', NULL, NULL, 0, NULL, NULL, NULL, NULL),
  ('R-EXPIRED',  'percent', 10, 'all',     true,  now() - interval '2 days', now() - interval '1 day', NULL, 0, NULL, NULL, NULL, NULL),
  ('R-USED',     'percent', 10, 'all',     true,  now() - interval '1 day', NULL, 1, 1, NULL, NULL, NULL, NULL),
  ('R-PRIVATE',  'percent', 10, 'private', true,  now() - interval '1 day', NULL, NULL, 0, NULL, NULL, NULL, NULL),
  ('R-COMPANY',  'percent', 10, 'company', true,  now() - interval '1 day', NULL, NULL, 0, NULL, NULL, NULL, NULL),
  ('R-COURSE',   'percent', 10, 'all',     true,  now() - interval '1 day', NULL, NULL, 0, ARRAY['c0000000-0000-4000-8000-000000000001']::uuid[], NULL, NULL, NULL),
  ('R-SERVICE',  'percent', 10, 'all',     true,  now() - interval '1 day', NULL, NULL, 0, NULL, ARRAY['c0000000-0000-4000-8000-000000000001']::uuid[], NULL, NULL),
  ('R-TYPE',     'percent', 10, 'all',     true,  now() - interval '1 day', NULL, NULL, 0, NULL, NULL, ARRAY['bundle'], NULL),
  ('R-MIN',      'percent', 10, 'all',     true,  now() - interval '1 day', NULL, NULL, 0, NULL, NULL, NULL, 30000);

DO $$
DECLARE
  other constant uuid := 'c0000000-0000-4000-8000-000000000002';
  c record;
  r record;
BEGIN
  FOR c IN SELECT * FROM (VALUES
    -- code, course, purchase type, service, customer type, expected code, expected text
    ('R-UNKNOWN',  NULL::uuid, NULL,     NULL::uuid, 'private', 'coupon_invalid',             'Ogiltig kupongkod.'),
    ('R-INACTIVE', NULL,       NULL,     NULL,       'private', 'coupon_invalid',             'Ogiltig kupongkod.'),
    ('R-FUTURE',   NULL,       NULL,     NULL,       'private', 'coupon_invalid',             'Ogiltig kupongkod.'),
    ('R-EXPIRED',  NULL,       NULL,     NULL,       'private', 'coupon_invalid',             'Ogiltig kupongkod.'),
    ('R-USED',     NULL,       NULL,     NULL,       'private', 'coupon_invalid',             'Ogiltig kupongkod.'),
    ('R-PRIVATE',  NULL,       NULL,     NULL,       'company', 'coupon_private_only',        'Kupongkoden gäller endast för privatkunder.'),
    ('R-COMPANY',  NULL,       NULL,     NULL,       'private', 'coupon_company_only',        'Kupongkoden gäller endast för företag/organisationer.'),
    ('R-COURSE',   other,      'course', NULL,       'private', 'coupon_wrong_course',        'Kupongkoden gäller inte för denna kurs.'),
    ('R-SERVICE',  NULL,       NULL,     other,      'private', 'coupon_wrong_service',       'Kupongkoden gäller inte för denna tjänst.'),
    ('R-TYPE',     NULL,       'course', NULL,       'private', 'coupon_wrong_purchase_type', 'Kupongkoden gäller inte för detta köpalternativ.'),
    ('R-MIN',      NULL,       NULL,     NULL,       'private', 'coupon_min_amount',          'Kupongkoden kräver ett minimiköp på 300 kr.')
  ) AS v(code, course, purchase_type, service, customer_type, reason, message) LOOP
    SELECT * INTO r FROM public.validate_coupon(c.code, c.course, c.purchase_type, 20000, c.service, c.customer_type);
    IF r.valid OR r.error_code IS DISTINCT FROM c.reason OR r.error_message IS DISTINCT FROM c.message
       OR r.coupon_id IS NOT NULL OR r.discount_cents <> 0 OR r.final_price_cents <> 20000
       OR r.min_amount_cents IS DISTINCT FROM (CASE WHEN c.reason = 'coupon_min_amount' THEN 30000 END) THEN
      RAISE EXCEPTION 'FAIL: % should be refused with %, got %', c.code, c.reason, r;
    END IF;
    RAISE NOTICE 'OK % gives %', c.code, c.reason;
  END LOOP;

  SELECT * INTO r FROM public.validate_coupon('r-ok', NULL, NULL, 20000);
  IF NOT r.valid OR r.error_code IS NOT NULL OR r.error_message IS NOT NULL OR r.min_amount_cents IS NOT NULL
     OR r.coupon_id IS NULL OR r.discount_cents <> 2000 OR r.final_price_cents <> 18000 THEN
    RAISE EXCEPTION 'FAIL: a valid coupon should have no code and 10 percent off, got %', r;
  END IF;
  RAISE NOTICE 'OK a valid coupon has no code';
END $$;

-- The function was dropped and created again: the privileges and the settings must be the same as before.
DO $$
DECLARE
  f constant regprocedure := 'public.validate_coupon(text,uuid,text,integer,uuid,text)'::regprocedure;
  p record;
BEGIN
  SELECT prosecdef, proconfig, proowner::regrole::text AS owner,
         (SELECT array_agg(CASE a.grantee WHEN 0 THEN 'PUBLIC' ELSE a.grantee::regrole::text END ORDER BY 1)
          FROM aclexplode(proacl) a) AS grantees
  INTO p FROM pg_proc WHERE oid = f;
  IF NOT p.prosecdef OR p.owner <> 'postgres' OR p.proconfig IS DISTINCT FROM ARRAY['search_path=public']
     OR NOT p.grantees @> ARRAY['anon', 'authenticated', 'service_role'] OR 'PUBLIC' = ANY (p.grantees) THEN
    RAISE EXCEPTION 'FAIL: validate_coupon has the wrong owner, search_path or privileges: %', p;
  END IF;
  IF (SELECT count(*) FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname = 'validate_coupon') <> 1 THEN
    RAISE EXCEPTION 'FAIL: there should be exactly one validate_coupon';
  END IF;
  RAISE NOTICE 'OK owner, search_path and privileges are kept';
END $$;

SET LOCAL ROLE anon;
DO $$
BEGIN
  IF (SELECT error_code FROM public.validate_coupon('R-MIN', NULL, NULL, 100)) <> 'coupon_min_amount' THEN
    RAISE EXCEPTION 'FAIL: a visitor should get the code';
  END IF;
  RAISE NOTICE 'OK a visitor who is not signed in gets the code';
END $$;
RESET ROLE;

ROLLBACK;
