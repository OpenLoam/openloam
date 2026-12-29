-- Allow purchase_type 'event' in payments.
--
-- Problem: payments_purchase_type_check only allowed course/bundle/service, but
-- create-event-checkout-session writes purchase_type = 'event'. The insert always failed
-- on the CHECK constraint (the error was only logged), so event purchases had no payments row.
-- There are therefore no rows to migrate; existing values are unaffected.

ALTER TABLE public.payments DROP CONSTRAINT IF EXISTS payments_purchase_type_check;
ALTER TABLE public.payments ADD CONSTRAINT payments_purchase_type_check
  CHECK (purchase_type = ANY (ARRAY['course'::text, 'bundle'::text, 'service'::text, 'event'::text]));

INSERT INTO public.admin_settings (key, value) VALUES ('schema_version', '20261126110000')
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
