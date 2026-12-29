-- Default language as a setting: new installations get English, existing ones keep Swedish.
-- A migration (not a script) because it must run on every installation and can decide
-- "existing" from the database: if there are courses the installation is in use and gets `sv` (which it had
-- hard-coded before). The row is only created if missing, so a choice in admin is never overwritten.
-- admin_settings is already publicly readable (policy "Public read site settings") and writable for
-- admin; no new GRANTs are needed.
INSERT INTO public.admin_settings (key, value)
SELECT 'default_language',
       CASE WHEN EXISTS (SELECT 1 FROM public.courses) THEN 'sv' ELSE 'en' END
ON CONFLICT (key) DO NOTHING;

-- profiles.preferred_language has DEFAULT 'sv' NOT NULL, so a new user on an English
-- installation would otherwise be switched to Swedish on sign-in. New profiles get the language from
-- the sign-up (the language controls no permissions, so user_metadata is fine here), otherwise
-- the installation's default_language, otherwise 'en'. Existing profiles are not touched.
-- CREATE OR REPLACE keeps the owner and GRANTs; the definition is otherwise as in init.
CREATE OR REPLACE FUNCTION public.handle_new_user() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  lang text;
begin
  lang := new.raw_user_meta_data->>'preferred_language';
  if lang is null or lang not in ('sv', 'en') then
    select value into lang from public.admin_settings where key = 'default_language';
  end if;
  if lang is null or lang not in ('sv', 'en') then
    lang := 'en';
  end if;
  insert into public.profiles (id, email, name, preferred_language)
  values (new.id, new.email, new.raw_user_meta_data->>'name', lang);
  return new;
end;
$$;

INSERT INTO public.admin_settings (key, value) VALUES ('schema_version', '20261209130000')
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
