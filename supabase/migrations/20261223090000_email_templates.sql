-- reusable templates for manual emails (Admin > Email).
-- Admin only: every policy requires is_admin(); anon gets nothing. One policy per operation.
-- subject/html are Swedish, subject_en/html_en the optional English version (empty = none).
-- Placeholders ({{name}}, ...) are stored as plain text and replaced on the server in send-email.

CREATE TABLE IF NOT EXISTS public.email_templates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 120),
  subject text NOT NULL DEFAULT '' CHECK (char_length(subject) <= 300),
  subject_en text NOT NULL DEFAULT '' CHECK (char_length(subject_en) <= 300),
  html text NOT NULL DEFAULT '' CHECK (char_length(html) <= 200000),
  html_en text NOT NULL DEFAULT '' CHECK (char_length(html_en) <= 200000),
  email_type text NOT NULL DEFAULT 'nyheter'
    CHECK (email_type IN ('kursinfo', 'kursaktiviteter', 'nykurser', 'marknadsforing', 'nyheter')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.email_templates ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE TRIGGER email_templates_updated_at
  BEFORE UPDATE ON public.email_templates
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP POLICY IF EXISTS "Admin läser mejlmallar" ON public.email_templates;
DROP POLICY IF EXISTS "Admin skapar mejlmallar" ON public.email_templates;
DROP POLICY IF EXISTS "Admin ändrar mejlmallar" ON public.email_templates;
DROP POLICY IF EXISTS "Admin raderar mejlmallar" ON public.email_templates;

CREATE POLICY "Admin läser mejlmallar" ON public.email_templates
  FOR SELECT TO authenticated
  USING ((SELECT public.is_admin()));

CREATE POLICY "Admin skapar mejlmallar" ON public.email_templates
  FOR INSERT TO authenticated
  WITH CHECK ((SELECT public.is_admin()));

CREATE POLICY "Admin ändrar mejlmallar" ON public.email_templates
  FOR UPDATE TO authenticated
  USING ((SELECT public.is_admin()))
  WITH CHECK ((SELECT public.is_admin()));

CREATE POLICY "Admin raderar mejlmallar" ON public.email_templates
  FOR DELETE TO authenticated
  USING ((SELECT public.is_admin()));

-- Explicit grants (default privileges are revoked); nothing for anon.
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.email_templates TO authenticated;
GRANT ALL ON TABLE public.email_templates TO service_role;

-- sent_emails keeps the English version too (NULL = none was sent), so the history shows what every
-- recipient got. No new grants or policies: the existing admin-only RLS on sent_emails covers new columns.
ALTER TABLE public.sent_emails ADD COLUMN IF NOT EXISTS subject_en text;
ALTER TABLE public.sent_emails ADD COLUMN IF NOT EXISTS html_en text;

INSERT INTO public.admin_settings (key, value) VALUES ('schema_version', '20261223090000')
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
