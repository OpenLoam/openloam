-- Fee invoices (instructor_statements) lose the invoice email and the reference (often a person's name) when
-- the instructor's account is deleted, as service invoices do since 20261226120000 and course invoices since
-- 20261225130000. Before, both stayed on the row although the privacy page says that the email address is
-- removed.
--
-- BEFORE RUNNING THIS: it also cleans invoices whose account is already deleted, and THAT CANNOT BE UNDONE.
-- See how many first. The query is read-only and returns counts, no personal data:
--
--   SELECT count(*)                                              AS invoices_to_clean,
--          count(invoice_email)                                  AS with_email,
--          count(invoice_reference)                              AS with_reference,
--          count(*) FILTER (WHERE status = 'invoiced')           AS unpaid,
--          count(*) FILTER (WHERE status = 'invoiced' AND invoice_sent_at IS NULL) AS unpaid_not_sent
--     FROM public.instructor_statements
--    WHERE instructor_id IS NULL AND (invoice_email IS NOT NULL OR invoice_reference IS NOT NULL);
--
-- An unpaid invoice keeps the postal address but no longer has an address to email it to. If unpaid_not_sent
-- is above 0, send those invoices first.
--
--  * A trigger on instructor_statements does it whenever the row has no instructor, so it holds however the
--    account is deleted: delete-account, delete_user or directly in auth.users. The profile goes with the
--    account, and the foreign key's ON DELETE SET NULL is an UPDATE that runs the trigger.
--  * Kept, as accounting records: company name, registration number, address, number of fees, invoice number,
--    dates, amounts and tax.
--  * An unpaid invoice keeps its status and can still be marked as sent, paid or cancelled by an admin.
--  * Statements paid by card have no invoice details and are not changed.
--  * instructor_id can only be NULL after an account deletion: create_instructor_statement always sets it and
--    nothing else writes the column.
--
-- Safe to run before or after the frontend and the edge functions are deployed.

-- An invoice had to have an email, whatever its status. It still has to while the account exists.
ALTER TABLE public.instructor_statements DROP CONSTRAINT IF EXISTS instructor_statements_invoice_details;
ALTER TABLE public.instructor_statements ADD CONSTRAINT instructor_statements_invoice_details CHECK (
  payment_method <> 'invoice'
  OR (invoice_company_name IS NOT NULL AND invoice_org_nr IS NOT NULL AND invoice_address IS NOT NULL
      AND (invoice_email IS NOT NULL OR instructor_id IS NULL))
);

CREATE OR REPLACE FUNCTION public.clear_fee_invoice_contact() RETURNS trigger
LANGUAGE plpgsql SET search_path = public
AS $$
BEGIN
  NEW.invoice_email := NULL;
  NEW.invoice_reference := NULL;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.clear_fee_invoice_contact() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.clear_fee_invoice_contact() TO service_role;

DROP TRIGGER IF EXISTS instructor_statements_clear_contact ON public.instructor_statements;
CREATE TRIGGER instructor_statements_clear_contact
  BEFORE UPDATE ON public.instructor_statements
  FOR EACH ROW WHEN (NEW.instructor_id IS NULL)
  EXECUTE FUNCTION public.clear_fee_invoice_contact();

-- Accounts deleted before this migration. The same rows as the query above counts.
UPDATE public.instructor_statements
   SET invoice_email = NULL, invoice_reference = NULL
 WHERE instructor_id IS NULL AND (invoice_email IS NOT NULL OR invoice_reference IS NOT NULL);

INSERT INTO public.admin_settings (key, value) VALUES ('schema_version', '20261227120000')
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
