-- Display currency for new profiles follows the site (#32 trial run, 2026-12-19).
--
-- Until now every new profile got preferred_currency = 'SEK' from the column default, so a new
-- English-language installation showed Swedish kronor until each user changed it. Now the column
-- is empty (NULL) until the user picks a currency in the profile, and the frontend
-- (useCurrencyPrefs) uses the site's default: EUR when the default language is English, SEK when
-- it is Swedish. Existing rows keep their stored value. The CHECK constraint already lets NULL
-- through (NULL = ANY(...) is not false).

ALTER TABLE public.profiles
  ALTER COLUMN preferred_currency DROP DEFAULT,
  ALTER COLUMN preferred_currency DROP NOT NULL;

COMMENT ON COLUMN public.profiles.preferred_currency IS
  'Chosen display currency: SEK or EUR (approximate conversion). NULL = not chosen, the site default applies (EUR for English, SEK for Swedish).';

INSERT INTO public.admin_settings (key, value) VALUES ('schema_version', '20261219220000')
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
