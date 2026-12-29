-- dubbel opt-in för leads. Nyhetsbrevsrutan i freebie-formuläret och Cal.com-frågan
-- `newsletter` ger bara ett väntande samtycke; det gäller först när personen klickat på
-- bekräftelselänken i mejlet (art. 7.1 GDPR: samtycket ska gå att visa).
--
-- Modell: `subscribed_to_newsletter` betyder fortsatt "samtycket gäller" och är det enda som
-- send-email/send-campaign-email läser. Nya leads får false tills bekräftelsen kommer; då sätts
-- den till true (och kontot får opt-in för nyheter + marknadsföring). Därför räknar utskicken
-- aldrig väntande samtycken, utan någon ändring i send-*.
--
-- Beslut (2026-12-11): befintliga leads med samtycke behålls och märks som samtycke från före
-- dubbel opt-in (consent_before_double_optin). Inget mejl skickas och ingen förlorar samtycket.
--
-- Tabellen läses av admin (policy admin_read_campaign_leads) och skrivs bara av service_role.
-- Inga nya policies eller grants behövs för kolumnerna; anon har inga policies på tabellen.

ALTER TABLE public.campaign_leads
  ADD COLUMN IF NOT EXISTS newsletter_requested_at timestamptz,
  ADD COLUMN IF NOT EXISTS newsletter_confirmed_at timestamptz,
  ADD COLUMN IF NOT EXISTS newsletter_confirm_token_hash text,
  ADD COLUMN IF NOT EXISTS newsletter_confirm_expires_at timestamptz,
  ADD COLUMN IF NOT EXISTS consent_before_double_optin boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN public.campaign_leads.newsletter_requested_at IS
  'När rutan för nyhetsbrev och erbjudanden kryssades i (#375). Samtycket gäller först när newsletter_confirmed_at är satt.';
COMMENT ON COLUMN public.campaign_leads.newsletter_confirmed_at IS
  'När personen bekräftade via länken i mejlet (#375). Då sätts subscribed_to_newsletter = true.';
COMMENT ON COLUMN public.campaign_leads.newsletter_confirm_token_hash IS
  'SHA-256 (hex) av engångstoken i bekräftelselänken (#375). Själva token sparas aldrig; töms vid avregistrering.';
COMMENT ON COLUMN public.campaign_leads.newsletter_confirm_expires_at IS
  'Bekräftelselänkens sista giltighetstid (#375).';
COMMENT ON COLUMN public.campaign_leads.consent_before_double_optin IS
  'Samtycke som fanns före dubbel opt-in (#375, beslut 2026-12-11): gäller som förut men saknar bekräftelse.';

-- Token slås upp via hashen; unik så att en träff alltid är en rad.
CREATE UNIQUE INDEX IF NOT EXISTS campaign_leads_newsletter_confirm_token_hash_idx
  ON public.campaign_leads (newsletter_confirm_token_hash)
  WHERE newsletter_confirm_token_hash IS NOT NULL;

-- Märk befintliga samtycken (körs en gång; nya leads får aldrig true utan bekräftelse).
UPDATE public.campaign_leads
   SET consent_before_double_optin = true
 WHERE subscribed_to_newsletter = true
   AND newsletter_confirmed_at IS NULL;

INSERT INTO public.admin_settings (key, value) VALUES ('schema_version', '20261218100000')
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
