-- Purging of event sign-ups and service bookings (GDPR art. 5.1 e), added to purge_expired_data().
--
-- Decided by the maintainer 2026-12-24: event sign-ups are deleted 12 months after the event and service bookings 3 years
-- after the booked time. The periods are fixed and the same as RETENTION in src/lib/privacyPolicy.ts
-- (src/test/retentionPurge.test.ts keeps them in sync).
--
-- This migration deletes nothing itself: the rows go the next time the job retention-purge runs. Before it is
-- run in production: run supabase/retention_preview.sql (read-only), which counts what is due for deletion. A run takes
-- at most 10,000 rows per table, so a larger number is spread over several nights.
-- The marked queries below are the same in both files.
--
-- Event sign-ups:
--   * The date is the one signed up for (event_date, never NULL). For a single event that was moved later, its
--     current date counts if it is later: event_date is not updated when an admin moves the event.
--     An old event that is reused with a new date therefore keeps its old sign-ups too. They are counted in
--     event_signups_kept_moved_event.
--     Cancelled and unpublished events follow the same date.
--   * A sign-up that belongs to a purchase is kept. It is the only place that says which event and date a
--     payment was for (payments has neither) and that holds the consent to immediate delivery. It has no
--     name, email address or free text. An abandoned checkout (pending, no completed payment) is no purchase.
--
-- Service bookings:
--   * booked_at is the booked time, but nothing in the app sets it: the form on the service page is a
--     request without a time. Without a time, the day of the request counts, or the person's latest purchase of
--     the same service if that is later. A row with neither date is kept and reported.
--   * No accounting records are linked to the rows: payments and service_purchases have no foreign key here.

-- ── 1. What is past the limit (internal, only used by the purge) ───────────────────
CREATE OR REPLACE FUNCTION public._expired_event_signups()
RETURNS TABLE (id uuid, is_purchase boolean, is_moved boolean)
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  -- <expired event sign-ups>
  SELECT s.id,
         (s.payment_status = 'refunded'
          OR s.amount_paid_cents > 0
          OR s.withdrawal_consent_at IS NOT NULL
          OR (s.stripe_session_id IS NOT NULL AND s.payment_status <> 'pending')
          OR EXISTS (SELECT 1 FROM public.payments p
                     WHERE p.stripe_session_id = s.stripe_session_id
                       AND p.status NOT IN ('pending', 'failed', 'expired'))) AS is_purchase,
         COALESCE(e.event_type <> 'recurring'
                  AND (GREATEST(e.start_time, e.end_time) AT TIME ZONE 'Europe/Stockholm')::date >= cutoff.day, false) AS is_moved
  FROM public.event_signups s
  JOIN public.events e ON e.id = s.event_id
  CROSS JOIN (SELECT ((now() AT TIME ZONE 'Europe/Stockholm')::date - interval '12 months')::date AS day) AS cutoff
  WHERE s.event_date < cutoff.day
  -- </expired event sign-ups>
$$;

CREATE OR REPLACE FUNCTION public._expired_service_bookings()
RETURNS TABLE (id uuid)
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  -- <expired service bookings>
  SELECT b.id
  FROM public.service_bookings b
  WHERE COALESCE(b.booked_at, b.created_at) IS NOT NULL
    AND COALESCE(b.booked_at,
                 GREATEST(b.created_at,
                          (SELECT max(GREATEST(sp.created_at, sp.paid_at)) FROM public.service_purchases sp
                           WHERE sp.user_id = b.user_id AND sp.service_id = b.service_id
                             AND sp.payment_status IN ('paid', 'invoiced', 'refunded'))))
        < now() - interval '3 years'
  -- </expired service bookings>
$$;

REVOKE ALL ON FUNCTION public._expired_event_signups() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._expired_service_bookings() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._expired_event_signups() TO service_role;
GRANT EXECUTE ON FUNCTION public._expired_service_bookings() TO service_role;

-- ── 2. The purge: the same as in 20261217100000 plus the two tables ─────────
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
  v_signups          integer;
  v_signups_kept     integer;
  v_signups_moved    integer;
  v_bookings         integer;
  v_bookings_undated integer;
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

  -- Event sign-ups and service bookings (#592). At most 10,000 rows per table and run; the rest go the next night.
  DELETE FROM public.event_signups
  WHERE id IN (SELECT x.id FROM public._expired_event_signups() x WHERE NOT x.is_purchase AND NOT x.is_moved LIMIT 10000);
  GET DIAGNOSTICS v_signups = ROW_COUNT;
  SELECT count(*) INTO v_signups_kept FROM public._expired_event_signups() x WHERE x.is_purchase;
  SELECT count(*) INTO v_signups_moved FROM public._expired_event_signups() x WHERE x.is_moved AND NOT x.is_purchase;
  DELETE FROM public.service_bookings
  WHERE id IN (SELECT x.id FROM public._expired_service_bookings() x LIMIT 10000);
  GET DIAGNOSTICS v_bookings = ROW_COUNT;
  SELECT count(*) INTO v_bookings_undated FROM public.service_bookings WHERE booked_at IS NULL AND created_at IS NULL;

  RETURN jsonb_build_object(
    'leads_months', v_leads_months,
    'logs_months', v_logs_months,
    'leads_deleted', v_leads_deleted,
    'leads_anonymized', v_leads_anonymized,
    'sent_emails_deleted', v_sent_emails,
    'drip_reminder_sent_deleted', v_drip,
    'event_reminder_sent_deleted', v_event,
    'event_signups_deleted', v_signups,
    'event_signups_kept_as_purchase', v_signups_kept,
    'event_signups_kept_moved_event', v_signups_moved,
    'service_bookings_deleted', v_bookings,
    'service_bookings_without_date', v_bookings_undated
  );
END
$$;

COMMENT ON FUNCTION public.purge_expired_data() IS
  'Purges leads and email/reminder logs according to admin_settings.retention (#371), event sign-ups after 12 months and service bookings after 3 years (#592). Only service_role (retention-purge).';

REVOKE ALL ON FUNCTION public.purge_expired_data() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.purge_expired_data() TO service_role;

INSERT INTO public.admin_settings (key, value) VALUES ('schema_version', '20261225140000')
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
