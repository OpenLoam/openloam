-- event log for stripe-webhook (support + duplicate protection).
-- One row per Stripe event (event_id unique). No content from the event and no personal data
-- is stored: only id, type, account, livemode, time, result and a short error message.
-- Only admin reads, only service_role writes (edge functions bypass RLS). No write policies.
-- The same table is reused by stripe-connect-webhook.

CREATE TABLE public.stripe_events (
  event_id    text PRIMARY KEY CHECK (event_id ~ '^evt_[A-Za-z0-9_]+$' AND length(event_id) <= 255),
  type        text NOT NULL CHECK (length(type) <= 100),
  account     text CHECK (account IS NULL OR account ~ '^acct_[A-Za-z0-9]+$'),  -- NULL = own keys
  livemode    boolean NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now(),
  -- 'processing' = in progress (atomic claim against double handling); 'error' may be handled again on Stripe's retry.
  result      text NOT NULL DEFAULT 'processing'
                CHECK (result IN ('processing', 'processed', 'duplicate', 'ignored', 'error')),
  error       text CHECK (error IS NULL OR length(error) <= 500)
);

CREATE INDEX stripe_events_received_at_idx ON public.stripe_events (received_at DESC);

ALTER TABLE public.stripe_events ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS stripe_events_select_admin ON public.stripe_events;
CREATE POLICY stripe_events_select_admin ON public.stripe_events
  FOR SELECT TO authenticated
  USING ((SELECT public.is_admin()));
-- Deliberately no INSERT/UPDATE/DELETE policy: service_role bypasses RLS.

REVOKE ALL ON TABLE public.stripe_events FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.stripe_events TO authenticated;
GRANT ALL ON TABLE public.stripe_events TO service_role;

-- Cleanup: delete rows older than 90 days, once a day (03:30 UTC). Plain SQL, no secret needed.
-- Idempotent: an existing job with the same name is unscheduled first.
DO $cron$
BEGIN
  PERFORM cron.unschedule(jobid) FROM cron.job WHERE jobname = 'stripe-events-prune';
  PERFORM cron.schedule(
    'stripe-events-prune',
    '30 3 * * *',
    $$DELETE FROM public.stripe_events WHERE received_at < now() - interval '90 days'$$
  );
END
$cron$;

INSERT INTO public.admin_settings (key, value) VALUES ('schema_version', '20261209120000')
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
