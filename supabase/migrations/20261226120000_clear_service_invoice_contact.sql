-- Service invoices lose the invoice email and the reference (often a person's name) when the buyer's
-- account is deleted, as course invoices do since 20261225130000. Before, both stayed on the row although
-- the privacy page says that the email address is removed.
--
--  * A trigger on service_purchases does it whenever the row has no account, so it holds however the
--    account is deleted: delete-account, delete_user or directly in auth.users (ON DELETE SET NULL is an
--    UPDATE that runs the trigger). It also holds when pseudonymize_account fails, which does not stop
--    delete-account.
--  * Kept, as accounting records: company name, registration number, address, country, what was bought,
--    invoice number, dates, amounts, tax and coupon.
--  * An unpaid invoice keeps its status and can still be marked as sent, paid or cancelled by an admin.
--  * Invoices whose account is already deleted are cleaned here. user_id can only be NULL after an account
--    deletion (it was NOT NULL until 20261214100000). Two columns are changed; this cannot be undone.
--
-- Safe to run before or after the frontend and the edge functions are deployed.

-- An unpaid invoice had to have an email. It still has to while the account exists.
ALTER TABLE public.service_purchases DROP CONSTRAINT IF EXISTS service_purchases_invoice_snapshot_check;
ALTER TABLE public.service_purchases ADD CONSTRAINT service_purchases_invoice_snapshot_check CHECK (
  payment_status <> 'invoiced'
  OR (invoice_company_name IS NOT NULL AND invoice_org_nr IS NOT NULL AND invoice_address IS NOT NULL
      AND (invoice_email IS NOT NULL OR user_id IS NULL)
      AND net_amount_cents IS NOT NULL AND net_amount_cents > 0
      AND tax_rate IS NOT NULL AND tax_amount_cents IS NOT NULL)
);

CREATE OR REPLACE FUNCTION public.clear_service_invoice_contact() RETURNS trigger
LANGUAGE plpgsql SET search_path = public
AS $$
BEGIN
  NEW.invoice_email := NULL;
  NEW.invoice_reference := NULL;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.clear_service_invoice_contact() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.clear_service_invoice_contact() TO service_role;

DROP TRIGGER IF EXISTS service_purchases_clear_contact ON public.service_purchases;
CREATE TRIGGER service_purchases_clear_contact
  BEFORE UPDATE ON public.service_purchases
  FOR EACH ROW WHEN (NEW.user_id IS NULL)
  EXECUTE FUNCTION public.clear_service_invoice_contact();

-- Accounts deleted before this migration.
UPDATE public.service_purchases
   SET invoice_email = NULL, invoice_reference = NULL
 WHERE user_id IS NULL AND (invoice_email IS NOT NULL OR invoice_reference IS NOT NULL);

INSERT INTO public.admin_settings (key, value) VALUES ('schema_version', '20261226120000')
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
