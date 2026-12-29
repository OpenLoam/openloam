-- Blog import, part 2: author name and the source's id.
--
-- byline            Optional display name for the author. NULL = the site owner
--                   (owner_name). Not a permission field: written only by admin via
--                   existing policies ("Admin full access blog_posts").
-- import_source_id  The source's guid on import (e.g. WordPress). Lets a new
--                   import skip already imported posts. Not sensitive
--                   (readable for published posts like the other columns).
--
-- The table's GRANTs apply to the whole table, so new columns need none of their own.

ALTER TABLE public.blog_posts
  ADD COLUMN IF NOT EXISTS byline text,
  ADD COLUMN IF NOT EXISTS import_source_id text;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'blog_posts_byline_length') THEN
    ALTER TABLE public.blog_posts
      ADD CONSTRAINT blog_posts_byline_length
      CHECK (byline IS NULL OR char_length(btrim(byline)) BETWEEN 1 AND 120);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'blog_posts_import_source_id_length') THEN
    ALTER TABLE public.blog_posts
      ADD CONSTRAINT blog_posts_import_source_id_length
      CHECK (import_source_id IS NULL OR char_length(import_source_id) BETWEEN 1 AND 500);
  END IF;
END
$$;

-- A source post can only be imported once (a lock even with two concurrent imports).
CREATE UNIQUE INDEX IF NOT EXISTS blog_posts_import_source_id_key
  ON public.blog_posts (import_source_id)
  WHERE import_source_id IS NOT NULL;

INSERT INTO public.admin_settings (key, value) VALUES ('schema_version', '20261211120000')
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
