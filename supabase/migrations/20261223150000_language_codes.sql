-- language codes are checked by format instead of a fixed list, so that a language can be
-- installed without a schema change. Which languages a site offers is decided by the register in
-- src/lib/languages.ts and admin_settings.languages, not by the database.
-- Every existing value ('sv', 'en') fits the format, so no rows change.

ALTER TABLE public.pages DROP CONSTRAINT IF EXISTS pages_lang_check;
ALTER TABLE public.pages ADD CONSTRAINT pages_lang_check
  CHECK (lang ~ '^[a-z]{2}(-[A-Z]{2})?$');

ALTER TABLE public.profiles DROP CONSTRAINT IF EXISTS profiles_preferred_language_check;
ALTER TABLE public.profiles ADD CONSTRAINT profiles_preferred_language_check
  CHECK (preferred_language ~ '^[a-z]{2}(-[A-Z]{2})?$');

ALTER TABLE public.courses DROP CONSTRAINT IF EXISTS courses_language_check;
ALTER TABLE public.courses ADD CONSTRAINT courses_language_check
  CHECK (language ~ '^[a-z]{2}(-[A-Z]{2})?$');

INSERT INTO public.admin_settings (key, value) VALUES ('schema_version', '20261223150000')
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
