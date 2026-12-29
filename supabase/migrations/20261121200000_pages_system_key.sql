-- System pages: the home page and the module pages can be built from blocks in Admin → Pages.
--
-- A system page is an ordinary row in `pages` with `system_key` set, at most one per
-- language. The page is reached at its usual address (/, /tjanster, /kurser, …), not at
-- /sida/:slug. Without a published row the page shows its built-in look.
-- The keys mirror SYSTEM_PAGE_KEYS in src/lib/blocks/systemPages.ts.
--
-- RLS and GRANTs do not change: the column is covered by the table's existing policies
-- (published readable by everyone, drafts and writes only is_admin()).

ALTER TABLE public.pages
  ADD COLUMN IF NOT EXISTS system_key text;

ALTER TABLE public.pages DROP CONSTRAINT IF EXISTS pages_system_key_check;
ALTER TABLE public.pages
  ADD CONSTRAINT pages_system_key_check
  CHECK (system_key IS NULL OR system_key IN ('start', 'tjanster', 'kurser', 'blogg', 'gemenskap', 'om', 'kontakt'));

CREATE UNIQUE INDEX IF NOT EXISTS pages_system_key_lang_idx
  ON public.pages (system_key, lang)
  WHERE system_key IS NOT NULL;

COMMENT ON COLUMN public.pages.system_key IS
  'Systemsida (start, tjanster, kurser, blogg, gemenskap, om, kontakt) eller NULL för en egen sida. Unik per språk.';

INSERT INTO public.admin_settings (key, value) VALUES ('schema_version', '20261121200000')
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
