-- A blog tag can belong to one language. NULL = all languages, which is what every existing tag
-- gets, so nothing changes until an admin chooses a language for a tag.
--
-- The code works before this migration has been run: the column is only read with select('*'), and only
-- written when it exists or when there is something to write. No column grants are needed: anon and
-- authenticated have SELECT on the whole table, and only admin can write (RLS).

ALTER TABLE public.blog_tags ADD COLUMN IF NOT EXISTS lang text;

-- Same format as the other language columns (20261223150000).
ALTER TABLE public.blog_tags DROP CONSTRAINT IF EXISTS blog_tags_lang_check;
ALTER TABLE public.blog_tags ADD CONSTRAINT blog_tags_lang_check
  CHECK (lang ~ '^[a-z]{2}(-[A-Z]{2})?$');

COMMENT ON COLUMN public.blog_tags.lang IS 'The language the tag belongs to; NULL = all languages.';

INSERT INTO public.admin_settings (key, value) VALUES ('schema_version', '20261225180000')
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
