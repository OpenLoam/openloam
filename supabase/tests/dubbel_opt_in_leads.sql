-- SQL test for migration 20261218100000: double opt-in for leads.
-- New leads start without consent, existing consents are marked (not removed), the confirmation
-- token hash is unique and anon/authenticated cannot read leads.
-- Run locally against `supabase start` (never against production):
--   docker exec -i supabase_db_<project_id> psql -U postgres -v ON_ERROR_STOP=1 -X < supabase/tests/dubbel_opt_in_leads.sql
-- Everything runs in a transaction that is rolled back. Every check prints "OK ..." or raises an error.

BEGIN;

DO $$
DECLARE
  camp uuid; l_legacy uuid; l_new uuid; l_other uuid; n int; b boolean; dup boolean := false;
BEGIN
  INSERT INTO public.campaigns (name, slug, title, status, starts_at, ends_at)
    VALUES ('t375', 't375-' || gen_random_uuid(), 't375', 'active', now(), now() + interval '1 day')
    RETURNING id INTO camp;

  -- 1. A new lead has no consent and no pending request, and is not marked as pre-double-opt-in
  INSERT INTO public.campaign_leads (campaign_id, email) VALUES (camp, 'ny375@example.test') RETURNING id INTO l_new;
  SELECT subscribed_to_newsletter, consent_before_double_optin INTO b, dup FROM public.campaign_leads WHERE id = l_new;
  IF b OR dup THEN RAISE EXCEPTION 'FAIL: a new lead must have no consent and no legacy mark'; END IF;
  IF EXISTS (SELECT 1 FROM public.campaign_leads WHERE id = l_new AND (newsletter_requested_at IS NOT NULL
      OR newsletter_confirmed_at IS NOT NULL OR newsletter_confirm_token_hash IS NOT NULL)) THEN
    RAISE EXCEPTION 'FAIL: a new lead must have no request or confirmation';
  END IF;
  RAISE NOTICE 'OK 1 a new lead has no consent and no request';

  -- 2. The backfill statement from the migration marks existing consents and leaves the rest
  INSERT INTO public.campaign_leads (campaign_id, email, subscribed_to_newsletter) VALUES (camp, 'legacy375@example.test', true) RETURNING id INTO l_legacy;
  UPDATE public.campaign_leads SET consent_before_double_optin = true
   WHERE subscribed_to_newsletter = true AND newsletter_confirmed_at IS NULL AND campaign_id = camp;
  IF NOT (SELECT consent_before_double_optin AND subscribed_to_newsletter FROM public.campaign_leads WHERE id = l_legacy) THEN
    RAISE EXCEPTION 'FAIL: an existing consent must be marked and kept';
  END IF;
  IF (SELECT consent_before_double_optin FROM public.campaign_leads WHERE id = l_new) THEN
    RAISE EXCEPTION 'FAIL: a lead without consent must not be marked';
  END IF;
  RAISE NOTICE 'OK 2 only existing consents are marked';

  -- 3. The token hash is unique (a hit is always one row); several NULLs are fine
  UPDATE public.campaign_leads SET newsletter_confirm_token_hash = 'h375' WHERE id = l_new;
  INSERT INTO public.campaign_leads (campaign_id, email) VALUES (camp, 'annan375@example.test') RETURNING id INTO l_other;
  BEGIN
    UPDATE public.campaign_leads SET newsletter_confirm_token_hash = 'h375' WHERE id = l_other;
    RAISE EXCEPTION 'FAIL: the same hash on two leads must be rejected';
  EXCEPTION WHEN unique_violation THEN RAISE NOTICE 'OK 3 the token hash is unique';
  END;
END $$;

-- 4. anon and authenticated have no policy to read leads (the token hash cannot leak)
SET LOCAL ROLE anon;
DO $$
DECLARE n int;
BEGIN
  SELECT count(*) INTO n FROM public.campaign_leads;
  IF n <> 0 THEN RAISE EXCEPTION 'FAIL: anon must not see leads, got % rows', n; END IF;
  RAISE NOTICE 'OK 4a anon sees no leads';
END $$;
RESET ROLE;

SET LOCAL ROLE authenticated;
DO $$
DECLARE n int;
BEGIN
  SELECT count(*) INTO n FROM public.campaign_leads;
  IF n <> 0 THEN RAISE EXCEPTION 'FAIL: a non-admin must not see leads, got % rows', n; END IF;
  RAISE NOTICE 'OK 4b a signed-in non-admin sees no leads';
END $$;
RESET ROLE;

ROLLBACK;
