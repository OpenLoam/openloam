-- checkout.session.expired: abandoned pending purchases are marked `expired` in payments
-- (the row is not deleted – audit log). Only the CHECK constraint changes; no policies/grants.
ALTER TABLE public.payments DROP CONSTRAINT IF EXISTS payments_status_check;
ALTER TABLE public.payments ADD CONSTRAINT payments_status_check
  CHECK (status = ANY (ARRAY['pending','completed','failed','expired','refunded','paid']::text[]));

INSERT INTO public.admin_settings (key, value) VALUES ('schema_version', '20261126100000')
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
