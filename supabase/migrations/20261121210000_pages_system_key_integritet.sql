-- The privacy policy as a system page: the system key 'integritet' is allowed in `pages`.
--
-- The policy is editable content (Admin → Pages → Privacy policy) instead of
-- hard-coded text. Without a published row /integritet shows a neutral default template
-- (src/lib/privacyPolicy.ts). The keys mirror SYSTEM_PAGE_KEYS in
-- src/lib/blocks/systemPages.ts.
--
-- Only the CHECK constraint changes. RLS and GRANTs on `pages` are unchanged (published
-- rows readable by everyone, drafts and writes only is_admin()).

ALTER TABLE public.pages DROP CONSTRAINT IF EXISTS pages_system_key_check;
ALTER TABLE public.pages
  ADD CONSTRAINT pages_system_key_check
  CHECK (system_key IS NULL OR system_key IN ('start', 'tjanster', 'kurser', 'blogg', 'gemenskap', 'om', 'kontakt', 'integritet'));

COMMENT ON COLUMN public.pages.system_key IS
  'Systemsida (start, tjanster, kurser, blogg, gemenskap, om, kontakt, integritet) eller NULL för en egen sida. Unik per språk.';

INSERT INTO public.admin_settings (key, value) VALUES ('schema_version', '20261121210000')
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
