-- #666: a refund that reaches the site before its purchase is not lost.
-- When no purchase has the refunded payment, stripe-webhook keeps the payment's Stripe id on the event's row. The
-- purchase looks for it when it is recorded, and is then marked as refunded at once.
--
-- Only an id, no amount and no personal data. NULL on all other events. The rows are removed after 90 days as before,
-- and who may read and write the table is unchanged (admin reads, service_role writes).

ALTER TABLE public.stripe_events ADD COLUMN IF NOT EXISTS payment_intent_id text
  CONSTRAINT stripe_events_payment_intent_id_check CHECK (length(payment_intent_id) <= 255);

CREATE INDEX IF NOT EXISTS stripe_events_payment_intent_id_idx
  ON public.stripe_events (payment_intent_id) WHERE payment_intent_id IS NOT NULL;

COMMENT ON COLUMN public.stripe_events.payment_intent_id IS
  'Refund events only: the refunded payment, when no purchase had it yet (#666).';

INSERT INTO public.admin_settings (key, value) VALUES ('schema_version', '20261228100000')
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
