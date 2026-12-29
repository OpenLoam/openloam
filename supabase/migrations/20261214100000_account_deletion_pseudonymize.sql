-- account deletion should pseudonymise purchase records instead of deleting them, and
-- clean up leads and review names.
--
-- Decisions (2026-12-11):
--  * payments and service_purchases are accounting records (Swedish Bookkeeping Act, 7 years): the rows remain
--    with user_id = NULL (amount, date, Stripe id and, for business invoices on services, the invoice details
--    are kept; course invoices in enrollment_invoices follow enrollments and are deleted, known gap). The person's email on payments (user_email) is cleared.
--  * enrollments (and thus enrollment_invoices), event_signups, progress, reflections etc. are deleted as before (CASCADE): they are not
--    accounting records, and the payment details are in payments.
--  * Reviews remain with a neutral display name ("Tidigare deltagare" / "Former participant").
--  * campaign_leads with the account's email (or user_id) are deleted.
-- All of this is done by pseudonymize_account(), which the edge function delete-account calls before
-- auth.admin.deleteUser (the profile's email and language must be read before the profile disappears).

-- ── 1. payments.user_id and service_purchases.user_id: NULL allowed, SET NULL on deletion ─────
ALTER TABLE public.payments ALTER COLUMN user_id DROP NOT NULL;
ALTER TABLE public.payments DROP CONSTRAINT IF EXISTS payments_user_id_fkey;
ALTER TABLE public.payments
  ADD CONSTRAINT payments_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE SET NULL;

ALTER TABLE public.service_purchases ALTER COLUMN user_id DROP NOT NULL;
ALTER TABLE public.service_purchases DROP CONSTRAINT IF EXISTS service_purchases_user_id_fkey;
ALTER TABLE public.service_purchases
  ADD CONSTRAINT service_purchases_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE SET NULL;

-- ── 2. pseudonymize_account(p_user): only service_role (edge function delete-account) ──────────
-- Permission is decided by the caller's role (service_role), never by the parameter: no other role may run it.
CREATE OR REPLACE FUNCTION public.pseudonymize_account(p_user uuid)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_email   text;
  v_lang    text;
  v_leads   integer := 0;
  v_reviews integer := 0;
  v_pay     integer := 0;
BEGIN
  SELECT lower(btrim(email)), preferred_language INTO v_email, v_lang
  FROM public.profiles WHERE id = p_user;

  -- Leads: linked to the account or with the same email (may be from before sign-up).
  DELETE FROM public.campaign_leads
  WHERE user_id = p_user
     OR (v_email IS NOT NULL AND v_email <> '' AND lower(btrim(email)) = v_email);
  GET DIAGNOSTICS v_leads = ROW_COUNT;

  -- Reviews: the text and rating remain, the name and title (which can reveal the person) are replaced.
  UPDATE public.reviews
     SET display_name  = CASE WHEN v_lang = 'en' THEN 'Former participant' ELSE 'Tidigare deltagare' END,
         display_title = NULL
   WHERE user_id = p_user;
  GET DIAGNOSTICS v_reviews = ROW_COUNT;

  -- Payments: the email address is cleared; the rest of the row is an accounting record and remains
  -- (user_id is set to NULL by the FK when the account is deleted).
  UPDATE public.payments SET user_email = NULL WHERE user_id = p_user AND user_email IS NOT NULL;
  GET DIAGNOSTICS v_pay = ROW_COUNT;

  RETURN jsonb_build_object('leads_deleted', v_leads, 'reviews_anonymized', v_reviews, 'payments_cleared', v_pay);
END;
$$;

REVOKE ALL ON FUNCTION public.pseudonymize_account(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.pseudonymize_account(uuid) TO service_role;

-- ── 3. delete_user (admin deletion in Admin → All users): pseudonymise first ─────────
-- The same definition as in the base schema (admin guard, search_path, grants unchanged), plus a call to
-- pseudonymize_account before DELETE. Discord roles are not removed this way (known gap).
CREATE OR REPLACE FUNCTION "public"."delete_user"("target_user_id" "uuid") RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
begin
  if not exists (select 1 from profiles where id = auth.uid() and is_admin = true) then
    raise exception 'Åtkomst nekad: endast administratörer kan radera användare';
  end if;
  if target_user_id = auth.uid() then
    raise exception 'Du kan inte radera ditt eget konto';
  end if;
  perform public.pseudonymize_account(target_user_id);
  delete from auth.users where id = target_user_id;
end;
$$;

INSERT INTO public.admin_settings (key, value) VALUES ('schema_version', '20261214100000')
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
