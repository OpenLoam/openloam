-- marketing requires explicit consent (opt-in), and the consent is logged.
-- Decisions (2026-12-10):
--   * nyheter, marknadsforing and nykurser require a row in email_preferences with opted_in = true.
--     kursinfo is always on; kursaktiviteter is on until you unsubscribe.
--   * No "soft opt-in" for existing customers: course participants and service buyers also need a yes.
--   * Leads: the newsletter box (unticked) is the consent to the campaign's marketing too. Every
--     campaign email is marked 'info' (practical info, all signups) or 'marketing' (only consenting).
--   * The freebie form gets CAPTCHA and a limit per IP (the table freebie_claim_attempts below).

-- ── 1. Defaults: no consent without an explicit yes ──────────────────────────
-- A missing row is interpreted by the code per category (opt-in categories = no). The default only applies when
-- a row is created without opted_in, and then it must never become a yes.
ALTER TABLE public.email_preferences ALTER COLUMN opted_in SET DEFAULT false;
-- The freebie form's box was pre-ticked; a pre-ticked box is not consent (C-673/17).
ALTER TABLE public.campaign_leads ALTER COLUMN subscribed_to_newsletter SET DEFAULT false;

-- ── 2. Purpose of campaign emails ─────────────────────────────────────────────
-- 'info' (practical info about what you signed up for) only goes to the campaign's leads and requires no
-- marketing consent. Everything else is 'marketing'. Existing rows become 'marketing'.
ALTER TABLE public.campaign_emails
  ADD COLUMN IF NOT EXISTS purpose text NOT NULL DEFAULT 'marketing';
ALTER TABLE public.campaign_emails DROP CONSTRAINT IF EXISTS campaign_emails_purpose_check;
ALTER TABLE public.campaign_emails ADD CONSTRAINT campaign_emails_purpose_check
  CHECK (purpose IN ('info', 'marketing') AND (purpose = 'marketing' OR recipient_type = 'campaign_leads'));

-- The same function as in init (admin guard, SECURITY DEFINER, search_path), now with purpose.
-- CREATE OR REPLACE keeps the owner and privileges (REVOKE FROM PUBLIC, GRANT authenticated).
CREATE OR REPLACE FUNCTION public.sync_campaign_emails(p_campaign_id uuid, p_emails jsonb) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = auth.uid() AND is_admin = true) THEN
    RAISE EXCEPTION 'Åtkomst nekad';
  END IF;

  -- Only remove pending emails (sent ones must be kept)
  DELETE FROM public.campaign_emails
  WHERE campaign_id = p_campaign_id AND status = 'pending';

  INSERT INTO public.campaign_emails (campaign_id, subject, subject_en, html_body, html_body_en, send_at, recipient_type, purpose)
  SELECT
    p_campaign_id,
    (el->>'subject')::text,
    el->>'subject_en',
    COALESCE(el->>'html_body', ''),
    el->>'html_body_en',
    (el->>'send_at')::timestamptz,
    COALESCE(el->>'recipient_type', 'all')::text,
    -- 'info' only for leads; everything else (including unknown values) becomes marketing.
    CASE WHEN el->>'purpose' = 'info' AND COALESCE(el->>'recipient_type', 'all') = 'campaign_leads'
         THEN 'info' ELSE 'marketing' END
  FROM jsonb_array_elements(p_emails) AS el;
END;
$$;

-- ── 3. The consent log is written at sign-up, by the server ───────────────────
-- consents has no INSERT policy for users, and with email confirmation there is no session when
-- Signup runs. Therefore handle_new_user writes the log from raw_user_meta_data->'consents'. The log is
-- only evidence of what the person ticked and never controls permissions (user_metadata is fine here).
-- Marketing consent also creates the rows in email_preferences (nyheter, marknadsforing, nykurser).
-- Errors in the consent part are logged as a warning and never stop the sign-up.
-- The language part is unchanged from 20261209130000_default_language.sql.
CREATE OR REPLACE FUNCTION public.handle_new_user() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  lang text;
  c jsonb;
  marketing boolean;
begin
  lang := new.raw_user_meta_data->>'preferred_language';
  if lang is null or lang not in ('sv', 'en') then
    select value into lang from public.admin_settings where key = 'default_language';
  end if;
  if lang is null or lang not in ('sv', 'en') then
    lang := 'en';
  end if;
  insert into public.profiles (id, email, name, preferred_language)
  values (new.id, new.email, new.raw_user_meta_data->>'name', lang);

  begin
    c := new.raw_user_meta_data->'consents';
    if jsonb_typeof(c) = 'object' then
      if jsonb_typeof(c->'terms') = 'object' and (c->'terms'->>'accepted') = 'true' then
        insert into public.consents (user_id, type, accepted, consent_text, consent_version)
        values (new.id, 'terms_and_privacy', true,
                left(coalesce(c->'terms'->>'text', ''), 1000),
                left(coalesce(nullif(c->'terms'->>'version', ''), 'v1.0'), 20));
      end if;
      if jsonb_typeof(c->'marketing') = 'object' then
        marketing := (c->'marketing'->>'accepted') = 'true';
        insert into public.consents (user_id, type, accepted, consent_text, consent_version)
        values (new.id, 'marketing', marketing,
                left(coalesce(c->'marketing'->>'text', ''), 1000),
                left(coalesce(nullif(c->'marketing'->>'version', ''), 'v1.0'), 20));
        if marketing then
          insert into public.email_preferences (user_id, category, opted_in)
          values (new.id, 'nyheter', true), (new.id, 'marknadsforing', true), (new.id, 'nykurser', true)
          on conflict (user_id, category) do update set opted_in = true, updated_at = now();
        end if;
      end if;
    end if;
  exception when others then
    raise warning 'handle_new_user: samtyckesloggen kunde inte skrivas för %: %', new.id, sqlerrm;
  end;
  return new;
end;
$$;

-- ── 4. Limit for the freebie form ─────────────────────────────────────────────
-- One row per call to claim-campaign-freebie, with an HMAC of the IP address (never the address itself).
-- Only service_role (edge function) reads and writes; no policy for anon/authenticated.
CREATE TABLE IF NOT EXISTS public.freebie_claim_attempts (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ip_hash    text NOT NULL CHECK (ip_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS freebie_claim_attempts_ip_time_idx
  ON public.freebie_claim_attempts (ip_hash, created_at DESC);

ALTER TABLE public.freebie_claim_attempts ENABLE ROW LEVEL SECURITY;
-- Deliberately no policies: service_role bypasses RLS, nobody else should reach the table.
REVOKE ALL ON TABLE public.freebie_claim_attempts FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.freebie_claim_attempts TO service_role;

-- Cleanup: rows older than one day, every night 03:40 UTC. Idempotent.
DO $cron$
BEGIN
  PERFORM cron.unschedule(jobid) FROM cron.job WHERE jobname = 'freebie-claim-attempts-prune';
  PERFORM cron.schedule(
    'freebie-claim-attempts-prune',
    '40 3 * * *',
    $$DELETE FROM public.freebie_claim_attempts WHERE created_at < now() - interval '1 day'$$
  );
END
$cron$;

INSERT INTO public.admin_settings (key, value) VALUES ('schema_version', '20261210100000')
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
