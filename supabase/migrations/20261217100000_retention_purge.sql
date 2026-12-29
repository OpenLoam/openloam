-- Purging of leads and email/reminder logs (GDPR art. 5.1 e).
--
-- Decisions (2026-12-11), changeable in admin (admin_settings.retention):
--   * (inactivity_reminder_sent is not purged: it gives at most one reminder per user and course)
--   * leads without activity are deleted after 24 months (default),
--   * email and reminder logs are deleted after 12 months (default),
--   * unsubscribed leads are only kept as a block (email address + unsubscribe time).
--
-- "Without activity" for a lead = the lead's creation time (created_at) is older than the limit. The table has
-- no other activity column. Leads that are not purged (they are never cleaned up by age):
--   * linked to an account (user_id), the account has its own life cycle,
--   * with ongoing newsletter consent (subscribed_to_newsletter and not unsubscribed):
--     they still receive mailings, so they are active subscribers.
-- Unsubscribed leads (campaign_unsubscribed_at) are never deleted, but when both the creation time and
-- the unsubscribe are older than the limit, name, account link, course enrollment outcome and consent are cleared;
-- what remains is the email address, token and the unsubscribe so that the person is not emailed again.
--
-- The setting is read here with the same defaults and limits as src/lib/retention.ts
-- (parseRetention): keep in sync. The function is only called by the edge function retention-purge
-- (service_role, CRON_SECRET) via scripts/setup/cron.sql, which never runs automatically against production.

-- ── 1. The setting, with defaults and limits ─────────────────────────────────
CREATE OR REPLACE FUNCTION public._retention_months(p_field text, p_default integer)
RETURNS integer
LANGUAGE plpgsql
STABLE
SET search_path = public
AS $$
DECLARE
  v_raw  text;
  v_json jsonb;
  v_num  jsonb;
BEGIN
  SELECT value INTO v_raw FROM public.admin_settings WHERE key = 'retention';
  IF v_raw IS NULL THEN RETURN p_default; END IF;
  BEGIN
    v_json := v_raw::jsonb;
  EXCEPTION WHEN others THEN
    RETURN p_default;
  END;
  IF jsonb_typeof(v_json) <> 'object' OR v_json->'v' IS DISTINCT FROM '1'::jsonb THEN
    RETURN p_default;
  END IF;
  v_num := v_json->p_field;
  -- Only integers count; anything else gives the default. Limits 1–120 months.
  IF v_num IS NULL OR jsonb_typeof(v_num) <> 'number' OR (v_num #>> '{}')::numeric <> trunc((v_num #>> '{}')::numeric) THEN
    RETURN p_default;
  END IF;
  RETURN least(120::numeric, greatest(1::numeric, (v_num #>> '{}')::numeric))::integer;
END
$$;

REVOKE ALL ON FUNCTION public._retention_months(text, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._retention_months(text, integer) TO service_role;

-- ── 2. The purge itself ──────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.purge_expired_data()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_leads_months integer := public._retention_months('leadsMonths', 24);
  v_logs_months  integer := public._retention_months('logsMonths', 12);
  v_lead_cutoff  timestamptz := now() - make_interval(months => v_leads_months);
  v_log_cutoff   timestamptz := now() - make_interval(months => v_logs_months);
  v_leads_deleted    integer;
  v_leads_anonymized integer;
  v_sent_emails      integer;
  v_drip             integer;
  v_event            integer;
BEGIN
  -- Leads without activity are deleted (see the header for what is exempt).
  DELETE FROM public.campaign_leads
  WHERE created_at < v_lead_cutoff
    AND campaign_unsubscribed_at IS NULL
    AND user_id IS NULL
    AND NOT subscribed_to_newsletter;
  GET DIAGNOSTICS v_leads_deleted = ROW_COUNT;

  -- Unsubscribed leads: only the block is kept.
  -- Campaign unsubscribe only sets campaign_unsubscribed_at; a lead that still has newsletter consent
  -- keeps receiving newsletters (send-email), so it is left alone.
  UPDATE public.campaign_leads
  SET name = NULL,
      user_id = NULL,
      freebie_enrollment_status = NULL
  WHERE campaign_unsubscribed_at IS NOT NULL
    AND NOT subscribed_to_newsletter
    AND created_at < v_lead_cutoff
    AND campaign_unsubscribed_at < v_lead_cutoff
    AND (name IS NOT NULL OR user_id IS NOT NULL OR freebie_enrollment_status IS NOT NULL);
  GET DIAGNOSTICS v_leads_anonymized = ROW_COUNT;

  -- Email and reminder logs.
  DELETE FROM public.sent_emails WHERE sent_at < v_log_cutoff;
  GET DIAGNOSTICS v_sent_emails = ROW_COUNT;
  DELETE FROM public.drip_reminder_sent WHERE sent_at < v_log_cutoff;
  GET DIAGNOSTICS v_drip = ROW_COUNT;
  -- inactivity_reminder_sent is deliberately NOT purged: get_inactivity_reminders allows at most one
  -- reminder per (user, course) ever (primary key + NOT EXISTS without time limit), so deleting the
  -- row would let the same person get the reminder again. It goes away with the account/course.
  DELETE FROM public.event_reminder_sent WHERE sent_at < v_log_cutoff;
  GET DIAGNOSTICS v_event = ROW_COUNT;

  RETURN jsonb_build_object(
    'leads_months', v_leads_months,
    'logs_months', v_logs_months,
    'leads_deleted', v_leads_deleted,
    'leads_anonymized', v_leads_anonymized,
    'sent_emails_deleted', v_sent_emails,
    'drip_reminder_sent_deleted', v_drip,
    'event_reminder_sent_deleted', v_event
  );
END
$$;

COMMENT ON FUNCTION public.purge_expired_data() IS
  'Gallrar leads och mejl-/påminnelseloggar enligt admin_settings.retention (#371). Bara service_role (retention-purge).';

REVOKE ALL ON FUNCTION public.purge_expired_data() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.purge_expired_data() TO service_role;

INSERT INTO public.admin_settings (key, value) VALUES ('schema_version', '20261217100000')
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
