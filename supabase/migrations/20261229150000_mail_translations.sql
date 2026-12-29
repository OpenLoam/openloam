-- Manual mailings, their templates and the send history in every language of the site, like campaign emails since
-- 20261223250000: `{ "es": { "subject": "…", "html": "…" } }`. Swedish stays in subject/html and English in *_en.
-- Only new columns with a default, so the previous version of the site works as before.

ALTER TABLE public.email_templates ADD COLUMN IF NOT EXISTS translations jsonb NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE public.scheduled_emails ADD COLUMN IF NOT EXISTS translations jsonb NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE public.sent_emails ADD COLUMN IF NOT EXISTS translations jsonb NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE public.email_templates DROP CONSTRAINT IF EXISTS email_templates_translations_check;
ALTER TABLE public.email_templates ADD CONSTRAINT email_templates_translations_check
  CHECK (public.is_translations(translations) AND octet_length(translations::text) <= 2000000);
ALTER TABLE public.scheduled_emails DROP CONSTRAINT IF EXISTS scheduled_emails_translations_check;
ALTER TABLE public.scheduled_emails ADD CONSTRAINT scheduled_emails_translations_check CHECK (public.is_translations(translations));
ALTER TABLE public.sent_emails DROP CONSTRAINT IF EXISTS sent_emails_translations_check;
ALTER TABLE public.sent_emails ADD CONSTRAINT sent_emails_translations_check CHECK (public.is_translations(translations));

-- scheduled_emails has column privileges (the status is set by the server only). The policies are unchanged: admin only.
GRANT INSERT (translations), UPDATE (translations) ON public.scheduled_emails TO authenticated;

INSERT INTO public.admin_settings (key, value) VALUES ('schema_version', '20261229150000')
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
