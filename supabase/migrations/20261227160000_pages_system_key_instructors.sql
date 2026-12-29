-- The instructor list as a system page: the system key 'instructors' is allowed in `pages`, so that
-- /instructors (/utbildare) can be built from blocks in Admin -> Pages. Without a published row the page
-- keeps its built-in look. The keys mirror SYSTEM_PAGE_KEYS in src/lib/blocks/systemPages.ts.
--
-- Only the CHECK constraint changes. RLS and GRANTs on `pages` are unchanged (published rows readable by
-- everyone, drafts and writes only is_admin()).

ALTER TABLE public.pages DROP CONSTRAINT IF EXISTS pages_system_key_check;
ALTER TABLE public.pages
  ADD CONSTRAINT pages_system_key_check
  CHECK (system_key IS NULL OR system_key IN ('start', 'tjanster', 'kurser', 'instructors', 'blogg', 'gemenskap', 'om', 'kontakt', 'integritet', 'villkor', 'accessibility'));

COMMENT ON COLUMN public.pages.system_key IS
  'System page (start, tjanster, kurser, instructors, blogg, gemenskap, om, kontakt, integritet, villkor, accessibility) or NULL for an own page. Unique per language.';

INSERT INTO public.admin_settings (key, value) VALUES ('schema_version', '20261227160000')
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
