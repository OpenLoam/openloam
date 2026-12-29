-- SQL test for migration 20261214100000: account deletion pseudonymises purchase records.
-- Runs locally against `supabase start` (never against production):
--   docker exec -i supabase_db_<project_id> psql -U postgres -v ON_ERROR_STOP=1 -X < supabase/tests/kontoradering_pseudonymisering.sql
-- Everything happens in a transaction that is rolled back. Each check prints "OK ..." or raises.

BEGIN;

INSERT INTO auth.users (id, email, instance_id, aud, role) VALUES
  ('a0000000-0000-4000-8000-000000000001', 'gone@test.invalid',  '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated'),
  ('a0000000-0000-4000-8000-000000000002', 'stays@test.invalid', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated');
INSERT INTO public.profiles (id, email, preferred_language) VALUES
  ('a0000000-0000-4000-8000-000000000001', 'gone@test.invalid', 'en'),
  ('a0000000-0000-4000-8000-000000000002', 'stays@test.invalid', 'sv')
ON CONFLICT (id) DO UPDATE SET email = EXCLUDED.email, preferred_language = EXCLUDED.preferred_language;

INSERT INTO public.courses (id, title, slug, is_published, is_free)
VALUES ('c0000000-0000-4000-8000-00000000000a', 'Kurs A', 'test-kurs-a', true, false);
INSERT INTO public.campaigns (id, name, slug, title, status, starts_at, ends_at)
VALUES ('b0000000-0000-4000-8000-00000000000a', 'K', 'test-k', 'K', 'active', now() - interval '1 day', now() + interval '1 day')
ON CONFLICT DO NOTHING;

INSERT INTO public.payments (id, user_id, course_id, stripe_session_id, amount_cents, status, user_email) VALUES
  ('e0000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001', 'c0000000-0000-4000-8000-00000000000a', 'cs_test_1', 10000, 'paid', 'gone@test.invalid');
INSERT INTO public.reviews (id, user_id, course_id, display_name, display_title, review_text, status) VALUES
  ('e1000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001', 'c0000000-0000-4000-8000-00000000000a', 'Anna Andersson', 'CEO', 'Bra', 'approved'),
  ('e1000000-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000002', 'c0000000-0000-4000-8000-00000000000a', 'Bo Bengtsson', NULL, 'Ok', 'approved');
INSERT INTO public.campaign_leads (campaign_id, email, name, user_id) VALUES
  ('b0000000-0000-4000-8000-00000000000a', 'GONE@test.invalid', 'Anna', NULL),
  ('b0000000-0000-4000-8000-00000000000a', 'stays@test.invalid', 'Bo', NULL);

SELECT public.pseudonymize_account('a0000000-0000-4000-8000-000000000001');

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM public.campaign_leads WHERE lower(email) = 'gone@test.invalid') THEN RAISE EXCEPTION 'FAIL: lead kept'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.campaign_leads WHERE email = 'stays@test.invalid') THEN RAISE EXCEPTION 'FAIL: other lead deleted'; END IF;
  RAISE NOTICE 'OK leads deleted by e-mail, others untouched';
  IF (SELECT display_name FROM public.reviews WHERE id = 'e1000000-0000-4000-8000-000000000001') <> 'Former participant' THEN RAISE EXCEPTION 'FAIL: review name'; END IF;
  IF (SELECT display_title FROM public.reviews WHERE id = 'e1000000-0000-4000-8000-000000000001') IS NOT NULL THEN RAISE EXCEPTION 'FAIL: review title'; END IF;
  IF (SELECT display_name FROM public.reviews WHERE id = 'e1000000-0000-4000-8000-000000000002') <> 'Bo Bengtsson' THEN RAISE EXCEPTION 'FAIL: other review changed'; END IF;
  RAISE NOTICE 'OK review anonymised, other review untouched';
END $$;

DELETE FROM auth.users WHERE id = 'a0000000-0000-4000-8000-000000000001';

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.payments
                 WHERE id = 'e0000000-0000-4000-8000-000000000001' AND user_id IS NULL AND user_email IS NULL AND amount_cents = 10000 AND stripe_session_id = 'cs_test_1')
  THEN RAISE EXCEPTION 'FAIL: payment not pseudonymised'; END IF;
  RAISE NOTICE 'OK payment kept with user_id NULL, e-mail cleared, amount and Stripe id intact';
  IF NOT EXISTS (SELECT 1 FROM public.reviews WHERE id = 'e1000000-0000-4000-8000-000000000001' AND user_id IS NULL)
  THEN RAISE EXCEPTION 'FAIL: review lost'; END IF;
  RAISE NOTICE 'OK review kept';
END $$;

-- Admin delete_user pseudonymises too (checked by code review; needs an admin JWT context).
-- Only service_role may run the function.
SET LOCAL ROLE authenticated;
DO $$ BEGIN
  BEGIN
    PERFORM public.pseudonymize_account('a0000000-0000-4000-8000-000000000002');
    RAISE EXCEPTION 'FAIL: authenticated could run pseudonymize_account';
  EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE 'OK authenticated denied';
  END;
END $$;
RESET ROLE;

ROLLBACK;
