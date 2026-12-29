-- The presentation text on an instructor's page in more than one language.
--
-- `bio` stays the text the instructor wrote first, in `language`. `bio_translations` holds the others:
--   { "sv": "…", "de": "…" }
-- A visitor whose language has no text gets `bio`. Nothing is moved or changed.
--
-- The code works before this migration has been run: the column is read with select('*') or a retry, and only
-- written when there is something to write.

-- An object of language codes, each with a text of the same length as `bio`. Which languages there are is up to the site.
CREATE OR REPLACE FUNCTION public.are_instructor_bios(p jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT CASE WHEN jsonb_typeof(p) IS DISTINCT FROM 'object' THEN false ELSE (
    SELECT count(*) <= 30 AND coalesce(bool_and(
      code ~ '^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$'
      AND jsonb_typeof(bio) = 'string' AND btrim(bio #>> '{}') <> '' AND char_length(bio #>> '{}') <= 2000
    ), true)
    FROM jsonb_each(p) AS t(code, bio)
  ) END;
$$;
-- Used by the CHECK below, so everyone who writes a row must be able to run it. It reads no tables.
REVOKE ALL ON FUNCTION public.are_instructor_bios(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.are_instructor_bios(jsonb) TO authenticated, service_role;

ALTER TABLE public.instructor_pages ADD COLUMN IF NOT EXISTS bio_translations jsonb NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE public.instructor_pages DROP CONSTRAINT IF EXISTS instructor_pages_bio_translations;
-- A language has one text: the first one is never repeated among the others.
ALTER TABLE public.instructor_pages ADD CONSTRAINT instructor_pages_bio_translations
  CHECK (public.are_instructor_bios(bio_translations) AND NOT bio_translations ? language);

-- The table has rights per column. The policies (one's own row, with the role) are unchanged.
GRANT INSERT (bio_translations), UPDATE (bio_translations) ON TABLE public.instructor_pages TO authenticated;

-- ── What visitors can read ──────────────────────────────────────────────────────────────────────
-- The same two functions as in 20261227150000 with the new field last. The columns of a function cannot be
-- changed with CREATE OR REPLACE, so they are dropped first and get their rights again below.
DROP FUNCTION IF EXISTS public.get_instructor_pages();
CREATE FUNCTION public.get_instructor_pages()
RETURNS TABLE (slug text, display_name text, bio text, language text, photo_path text, updated_at timestamptz, bio_translations jsonb)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT ip.slug, ip.display_name, ip.bio, ip.language, ip.photo_path, ip.updated_at, ip.bio_translations
    FROM public.instructor_pages ip
    JOIN public.profiles p ON p.id = ip.user_id
   WHERE ip.is_public AND p.is_instructor
   ORDER BY lower(ip.display_name), ip.slug;
$$;

DROP FUNCTION IF EXISTS public.get_instructor_page(text);
CREATE FUNCTION public.get_instructor_page(p_slug text)
RETURNS TABLE (
  slug text, display_name text, bio text, language text, photo_path text,
  website_url text, social_links text[], course_ids uuid[], bio_translations jsonb
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT ip.slug, ip.display_name, ip.bio, ip.language, ip.photo_path, ip.website_url, ip.social_links,
         ARRAY(
           SELECT c.id
             FROM public.course_instructors ci
             JOIN public.courses c ON c.id = ci.course_id
            WHERE ci.user_id = ip.user_id AND c.is_published AND c.listed
            ORDER BY c.created_at DESC, c.id
         ),
         ip.bio_translations
    FROM public.instructor_pages ip
    JOIN public.profiles p ON p.id = ip.user_id
   WHERE ip.slug = p_slug AND ip.is_public AND p.is_instructor;
$$;

REVOKE ALL ON FUNCTION public.get_instructor_pages() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.get_instructor_page(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_instructor_pages() TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_instructor_page(text) TO anon, authenticated, service_role;

INSERT INTO public.admin_settings (key, value) VALUES ('schema_version', '20261229130000')
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
