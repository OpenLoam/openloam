-- the welcome mail goes out once per enrolment and the event confirmation once per sign-up.
--
--  * enrollments.welcome_email_sent_at: set by send-welcome-email with a conditional update (WHERE ... IS NULL),
--    so only one of several simultaneous calls sends. Users have no UPDATE or DELETE on enrollments, so nobody
--    can clear it for themselves. Mail from enroll-participants (added by admin) does not set it.
--  * event_signups.confirmation_sent_at: the same for send-event-confirmation, set by claim_event_confirmation().
--    A participant can cancel a free sign-up (the row is deleted) and sign up again, and then gets a new
--    confirmation. event_confirmation_sends limits that: at most 10 per person in 24 hours, over all events.
--    The sign-up itself is never stopped by the limit.
--
-- Rows that exist when the migration runs are marked with the time of the migration: they have had their mail, or
-- belong to a purchase with its own receipt, and must not get a new one. Paid events are confirmed by
-- stripe-webhook, which does not use the marker.
--
-- The edge functions also work before this migration (_shared/mailClaim.ts).

-- ── 1. The markers ───────────────────────────────────────────────────────────
-- A default while the column is added marks the existing rows without firing the tables' UPDATE triggers.
ALTER TABLE public.enrollments   ADD COLUMN IF NOT EXISTS welcome_email_sent_at timestamptz DEFAULT now();
ALTER TABLE public.enrollments   ALTER COLUMN welcome_email_sent_at DROP DEFAULT;
ALTER TABLE public.event_signups ADD COLUMN IF NOT EXISTS confirmation_sent_at timestamptz DEFAULT now();
ALTER TABLE public.event_signups ALTER COLUMN confirmation_sent_at DROP DEFAULT;

COMMENT ON COLUMN public.enrollments.welcome_email_sent_at IS
  'When send-welcome-email sent its mail (#620). NULL = not sent by that function. Rows older than the migration have its time.';
COMMENT ON COLUMN public.event_signups.confirmation_sent_at IS
  'When send-event-confirmation sent its mail (#620). NULL = not sent by that function. Rows older than the migration have its time.';

-- ── 2. Sent confirmations per person, only for the limit ─────────────────────
CREATE TABLE IF NOT EXISTS public.event_confirmation_sends (
  id      uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  sent_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS event_confirmation_sends_user_time_idx
  ON public.event_confirmation_sends (user_id, sent_at);

ALTER TABLE public.event_confirmation_sends ENABLE ROW LEVEL SECURITY;
-- Deliberately no policies: service_role bypasses RLS, nobody else should reach the table.
REVOKE ALL ON TABLE public.event_confirmation_sends FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.event_confirmation_sends TO service_role;

COMMENT ON TABLE public.event_confirmation_sends IS
  'One row per event confirmation, for the limit in claim_event_confirmation() (#620). Rows older than a day are deleted every night by the job event-confirmation-sends-prune. Only service_role.';

-- ── 3. Claim the confirmation of a sign-up ───────────────────────────────────
-- Result: claimed (send it now), already_sent (also when the sign-up is gone or not valid) or limit.
-- SECURITY INVOKER: only service_role calls it, after send-event-confirmation has checked whose sign-up it is.
CREATE OR REPLACE FUNCTION public.claim_event_confirmation(p_signup uuid) RETURNS text
LANGUAGE plpgsql SET search_path = public
AS $$
DECLARE
  v_user uuid;
BEGIN
  SELECT s.user_id INTO v_user FROM public.event_signups s WHERE s.id = p_signup;
  IF v_user IS NULL THEN RETURN 'already_sent'; END IF;

  -- One claim at a time per person, so that simultaneous calls cannot pass the limit together.
  PERFORM pg_advisory_xact_lock(hashtext('event_confirmation'), hashtext(v_user::text));

  IF NOT EXISTS (SELECT 1 FROM public.event_signups s
                  WHERE s.id = p_signup AND s.payment_status = 'paid' AND s.confirmation_sent_at IS NULL) THEN
    RETURN 'already_sent';
  END IF;

  IF (SELECT count(*) FROM public.event_confirmation_sends o
       WHERE o.user_id = v_user AND o.sent_at >= now() - interval '24 hours') >= 10 THEN
    RETURN 'limit';
  END IF;

  UPDATE public.event_signups SET confirmation_sent_at = now()
   WHERE id = p_signup AND confirmation_sent_at IS NULL;
  IF NOT FOUND THEN RETURN 'already_sent'; END IF;
  INSERT INTO public.event_confirmation_sends (user_id) VALUES (v_user);
  RETURN 'claimed';
END;
$$;

REVOKE ALL ON FUNCTION public.claim_event_confirmation(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_event_confirmation(uuid) TO service_role;

-- ── 4. Cleanup: rows older than one day, every night 03:50 UTC. Idempotent. ──
DO $cron$
BEGIN
  PERFORM cron.unschedule(jobid) FROM cron.job WHERE jobname = 'event-confirmation-sends-prune';
  PERFORM cron.schedule(
    'event-confirmation-sends-prune',
    '50 3 * * *',
    $$DELETE FROM public.event_confirmation_sends WHERE sent_at < now() - interval '1 day'$$
  );
END
$cron$;

INSERT INTO public.admin_settings (key, value) VALUES ('schema_version', '20261227140000')
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
