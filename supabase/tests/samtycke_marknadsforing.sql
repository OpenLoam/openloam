-- SQL test for migration 20261210100000: the consent log is written at sign-up,
-- marketing requires an explicit yes, campaign emails are marked info/marketing and the limit table
-- is closed for anon/authenticated.
-- Runs locally against `supabase start` (never against production):
--   docker exec -i supabase_db_<project_id> psql -U postgres -v ON_ERROR_STOP=1 -X < supabase/tests/samtycke_marknadsforing.sql
-- Everything happens in a transaction that is rolled back. Run locally 2026-12-10 (OK, also ny_anvandare_sprak.sql).

BEGIN;

DO $$
DECLARE
  u_ja uuid := gen_random_uuid(); u_nej uuid := gen_random_uuid(); u_inget uuid := gen_random_uuid();
  u_trasig uuid := gen_random_uuid();
  n int; camp uuid;
BEGIN
  -- 1. yes to marketing: two log rows and opt-in for nyheter, marknadsforing, nykurser
  INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES (u_ja, 'ja363@example.test',
    '{"consents":{"terms":{"accepted":true,"text":"Villkor","version":"v1.0"},"marketing":{"accepted":true,"text":"Ja tack","version":"v1.0"}}}'::jsonb);
  SELECT count(*) INTO n FROM public.consents WHERE user_id = u_ja;
  IF n <> 2 THEN RAISE EXCEPTION 'FAIL: expected 2 consent rows, got %', n; END IF;
  SELECT count(*) INTO n FROM public.email_preferences
    WHERE user_id = u_ja AND opted_in AND category IN ('nyheter', 'marknadsforing', 'nykurser');
  IF n <> 3 THEN RAISE EXCEPTION 'FAIL: expected 3 opt-in rows, got %', n; END IF;

  -- 2. no to marketing: logged as no, no email preferences
  INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES (u_nej, 'nej363@example.test',
    '{"consents":{"terms":{"accepted":true,"text":"Villkor"},"marketing":{"accepted":false,"text":"Ja tack"}}}'::jsonb);
  SELECT count(*) INTO n FROM public.consents WHERE user_id = u_nej AND type = 'marketing' AND NOT accepted;
  IF n <> 1 THEN RAISE EXCEPTION 'FAIL: no should be logged, got % rows', n; END IF;
  SELECT count(*) INTO n FROM public.email_preferences WHERE user_id = u_nej;
  IF n <> 0 THEN RAISE EXCEPTION 'FAIL: no should not give email preferences, got %', n; END IF;

  -- 3. without consent data (e.g. an account created by admin): no log, no preferences
  INSERT INTO auth.users (id, email) VALUES (u_inget, 'inget363@example.test');
  SELECT count(*) INTO n FROM public.consents WHERE user_id = u_inget;
  IF n <> 0 THEN RAISE EXCEPTION 'FAIL: without data nothing should be logged, got %', n; END IF;

  -- 4. broken consent data never stops the sign-up
  INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES (u_trasig, 'trasig363@example.test',
    '{"consents":{"marketing":"ja"}}'::jsonb);
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = u_trasig) THEN
    RAISE EXCEPTION 'FAIL: the profile should be created despite broken consent data';
  END IF;

  -- 5. a new row without opted_in never becomes a yes; new leads have no consent
  INSERT INTO public.email_preferences (user_id, category, discord_opted_in) VALUES (u_nej, 'nyheter', true);
  IF (SELECT opted_in FROM public.email_preferences WHERE user_id = u_nej AND category = 'nyheter') THEN
    RAISE EXCEPTION 'FAIL: the default for opted_in should be false';
  END IF;
  INSERT INTO public.campaigns (name, slug, title, status, starts_at, ends_at)
    VALUES ('T363', 't363-' || gen_random_uuid(), 'T', 'draft', now(), now() + interval '1 day')
    RETURNING id INTO camp;
  INSERT INTO public.campaign_leads (campaign_id, email) VALUES (camp, 'lead363@example.test');
  IF (SELECT subscribed_to_newsletter FROM public.campaign_leads WHERE campaign_id = camp) THEN
    RAISE EXCEPTION 'FAIL: new leads should not have newsletter consent by default';
  END IF;

  -- 6. 'info' only for leads; existing/new rows without a purpose are marketing
  INSERT INTO public.campaign_emails (campaign_id, subject, html_body, send_at, recipient_type)
    VALUES (camp, 'a', 'b', now(), 'all');
  IF (SELECT purpose FROM public.campaign_emails WHERE campaign_id = camp) <> 'marketing' THEN
    RAISE EXCEPTION 'FAIL: the default purpose should be marketing';
  END IF;
  BEGIN
    INSERT INTO public.campaign_emails (campaign_id, subject, html_body, send_at, recipient_type, purpose)
      VALUES (camp, 'a', 'b', now(), 'all', 'info');
    RAISE EXCEPTION 'FAIL: info to all users should be denied';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  INSERT INTO public.campaign_emails (campaign_id, subject, html_body, send_at, recipient_type, purpose)
    VALUES (camp, 'a', 'b', now(), 'campaign_leads', 'info');

  -- 7. the limit table: only service_role
  IF has_table_privilege('anon', 'public.freebie_claim_attempts', 'SELECT')
     OR has_table_privilege('authenticated', 'public.freebie_claim_attempts', 'INSERT') THEN
    RAISE EXCEPTION 'FAIL: freebie_claim_attempts should be closed for anon/authenticated';
  END IF;

  RAISE NOTICE 'OK: samtycke_marknadsforing';
END
$$;

ROLLBACK;
