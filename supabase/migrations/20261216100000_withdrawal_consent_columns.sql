-- store the consent to immediate delivery in our own database, not only in Stripe metadata.
-- The seller bears the burden of proof. Courses and services are recorded on `payments`; paid events have no
-- `payments` row, so they are recorded on `event_signups`. Business buyers and purchases that end up at 0 kr
-- carry no consent (NULL).
--
-- Only service_role (stripe-webhook) writes the columns. Users have no UPDATE policy on either table, but the
-- free-event INSERT policy lets a user insert their own row, so a trigger also blanks the columns for the
-- `anon`/`authenticated` roles (a user can never plant or change a consent). SQL Editor and service_role pass.

ALTER TABLE public.payments
  ADD COLUMN IF NOT EXISTS withdrawal_consent_at timestamptz,
  ADD COLUMN IF NOT EXISTS withdrawal_consent_version text;

ALTER TABLE public.event_signups
  ADD COLUMN IF NOT EXISTS withdrawal_consent_at timestamptz,
  ADD COLUMN IF NOT EXISTS withdrawal_consent_version text;

CREATE OR REPLACE FUNCTION public.protect_withdrawal_consent_columns()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  -- Not SECURITY DEFINER: current_user is the role PostgREST switched to for the request.
  IF current_user IN ('anon', 'authenticated') THEN
    IF TG_OP = 'INSERT' THEN
      NEW.withdrawal_consent_at := NULL;
      NEW.withdrawal_consent_version := NULL;
    ELSE
      NEW.withdrawal_consent_at := OLD.withdrawal_consent_at;
      NEW.withdrawal_consent_version := OLD.withdrawal_consent_version;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.protect_withdrawal_consent_columns() FROM PUBLIC, anon, authenticated;
GRANT ALL ON FUNCTION public.protect_withdrawal_consent_columns() TO service_role;

DROP TRIGGER IF EXISTS payments_protect_withdrawal_consent ON public.payments;
CREATE TRIGGER payments_protect_withdrawal_consent
  BEFORE INSERT OR UPDATE ON public.payments
  FOR EACH ROW EXECUTE FUNCTION public.protect_withdrawal_consent_columns();

DROP TRIGGER IF EXISTS event_signups_protect_withdrawal_consent ON public.event_signups;
CREATE TRIGGER event_signups_protect_withdrawal_consent
  BEFORE INSERT OR UPDATE ON public.event_signups
  FOR EACH ROW EXECUTE FUNCTION public.protect_withdrawal_consent_columns();

INSERT INTO public.admin_settings (key, value) VALUES ('schema_version', '20261216100000')
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
