-- Instructor pages. Decisions by the maintainer 2026-12-25:
--   * A page may show name, photo, a short text, the instructor's listed courses, and links to their
--     website and social media.
--   * It is shown only when the instructor has turned it on. Off by default.
--
-- `profiles` and `course_instructors` are not publicly readable, and stay that way. Visitors cannot read
-- this table either: they get the pages through three functions that return the public fields only, for
-- pages that are turned on and whose owner still has the instructor role. A revoked role also turns the
-- page off, so that it is not shown again without a new choice, and a deleted account deletes it
-- (ON DELETE CASCADE).

-- Web addresses: http(s) only, no user name in front of the host, no spaces, quotes or angle brackets.
-- The same rule as `safeWebUrl` in src/lib/instructorPages.ts (keep in sync).
CREATE OR REPLACE FUNCTION public.are_web_links(p_links text[]) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT coalesce(bool_and(
    l IS NOT NULL AND char_length(l) <= 300
    AND l ~* '^https?://[a-z0-9.-]+(:[0-9]{1,5})?([/?#][^[:space:]<>"]*)?$'
  ), true)
  FROM unnest(p_links) AS l;
$$;
REVOKE ALL ON FUNCTION public.are_web_links(text[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.are_web_links(text[]) TO authenticated, service_role;

CREATE TABLE IF NOT EXISTS public.instructor_pages (
  user_id uuid PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
  slug text NOT NULL,
  display_name text NOT NULL,
  -- Plain text, never HTML.
  bio text NOT NULL DEFAULT '',
  -- The language the text is written in: decides the page's one address, as for courses.
  language text NOT NULL DEFAULT 'en',
  -- Path in the public `media` bucket. Always the owner's own folder, so the page can never load a
  -- picture from another site.
  photo_path text,
  website_url text,
  social_links text[] NOT NULL DEFAULT '{}',
  -- Turned on by the instructor only.
  is_public boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT instructor_pages_slug_key UNIQUE (slug),
  CONSTRAINT instructor_pages_slug_format CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' AND char_length(slug) <= 80),
  CONSTRAINT instructor_pages_name_length CHECK (btrim(display_name) <> '' AND char_length(display_name) <= 100),
  CONSTRAINT instructor_pages_bio_length CHECK (char_length(bio) <= 2000),
  CONSTRAINT instructor_pages_language_format CHECK (language ~ '^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$'),
  CONSTRAINT instructor_pages_photo_own_folder CHECK (
    photo_path ~ ('^instructors/' || user_id::text || '/profile/photo-[0-9]+\.(jpg|jpeg|png|webp|gif)$')
  ),
  CONSTRAINT instructor_pages_website CHECK (website_url IS NULL OR public.are_web_links(ARRAY[website_url])),
  CONSTRAINT instructor_pages_social_links CHECK (cardinality(social_links) <= 5 AND public.are_web_links(social_links))
);

DROP TRIGGER IF EXISTS instructor_pages_updated_at ON public.instructor_pages;
CREATE TRIGGER instructor_pages_updated_at BEFORE UPDATE ON public.instructor_pages
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.instructor_pages ENABLE ROW LEVEL SECURITY;

-- is_instructor() is also true for an admin without the role. A page belongs to an instructor, so the
-- policies read the role itself (one's own row in profiles is readable). Reading and deleting one's own
-- page works without the role: it is one's own personal data.
DROP POLICY IF EXISTS instructor_pages_select_own ON public.instructor_pages;
CREATE POLICY instructor_pages_select_own ON public.instructor_pages
  FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS instructor_pages_select_admin ON public.instructor_pages;
CREATE POLICY instructor_pages_select_admin ON public.instructor_pages
  FOR SELECT TO authenticated
  USING ((SELECT public.is_admin()));

DROP POLICY IF EXISTS instructor_pages_insert_own ON public.instructor_pages;
CREATE POLICY instructor_pages_insert_own ON public.instructor_pages
  FOR INSERT TO authenticated
  WITH CHECK (
    user_id = (SELECT auth.uid())
    AND (SELECT p.is_instructor FROM public.profiles p WHERE p.id = (SELECT auth.uid()))
  );

DROP POLICY IF EXISTS instructor_pages_update_own ON public.instructor_pages;
CREATE POLICY instructor_pages_update_own ON public.instructor_pages
  FOR UPDATE TO authenticated
  USING (
    user_id = (SELECT auth.uid())
    AND (SELECT p.is_instructor FROM public.profiles p WHERE p.id = (SELECT auth.uid()))
  )
  WITH CHECK (
    user_id = (SELECT auth.uid())
    AND (SELECT p.is_instructor FROM public.profiles p WHERE p.id = (SELECT auth.uid()))
  );

DROP POLICY IF EXISTS instructor_pages_delete_own ON public.instructor_pages;
CREATE POLICY instructor_pages_delete_own ON public.instructor_pages
  FOR DELETE TO authenticated
  USING (user_id = (SELECT auth.uid()));

-- The photo goes with the page. The policies for an instructor's folder (20261218110000) require the role, so
-- these two let anyone find and delete the page photos in their own folder, and no other files.
DROP POLICY IF EXISTS "Own instructor page photos: list" ON storage.objects;
CREATE POLICY "Own instructor page photos: list" ON storage.objects
  FOR SELECT TO authenticated
  USING (
    bucket_id = 'media'
    AND name ~ ('^instructors/' || (SELECT auth.uid())::text || '/profile/photo-[0-9]+\.[a-z]+$')
  );
DROP POLICY IF EXISTS "Own instructor page photos: delete" ON storage.objects;
CREATE POLICY "Own instructor page photos: delete" ON storage.objects
  FOR DELETE TO authenticated
  USING (
    bucket_id = 'media'
    AND name ~ ('^instructors/' || (SELECT auth.uid())::text || '/profile/photo-[0-9]+\.[a-z]+$')
  );

-- A page that was on must not come back by itself when a revoked role is given back. On the profile, so that
-- it holds however the role is changed, also for an admin. Also when the role is given: a page turned on in
-- the same moment as the role was revoked is caught then.
CREATE OR REPLACE FUNCTION public.turn_off_instructor_page() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  UPDATE public.instructor_pages SET is_public = false WHERE user_id = NEW.id AND is_public;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.turn_off_instructor_page() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS profiles_turn_off_instructor_page ON public.profiles;
CREATE TRIGGER profiles_turn_off_instructor_page AFTER UPDATE ON public.profiles
  FOR EACH ROW WHEN (OLD.is_instructor IS DISTINCT FROM NEW.is_instructor)
  EXECUTE FUNCTION public.turn_off_instructor_page();

-- No rights for anon at all. The owner and the dates cannot be changed.
REVOKE ALL ON TABLE public.instructor_pages FROM PUBLIC, anon, authenticated;
GRANT SELECT, DELETE ON TABLE public.instructor_pages TO authenticated;
GRANT INSERT (user_id, slug, display_name, bio, language, photo_path, website_url, social_links, is_public)
  ON TABLE public.instructor_pages TO authenticated;
GRANT UPDATE (slug, display_name, bio, language, photo_path, website_url, social_links, is_public)
  ON TABLE public.instructor_pages TO authenticated;
GRANT ALL ON TABLE public.instructor_pages TO service_role;

-- ── What visitors can read ──────────────────────────────────────────────────────────────────────
-- SECURITY DEFINER because the role and the links between instructors and courses are not public. The
-- functions never return a name or an address from `profiles`, nor the user id as a field (the path of a
-- photo contains it, like every other file an instructor uploads).

-- All pages that are turned on.
CREATE OR REPLACE FUNCTION public.get_instructor_pages()
RETURNS TABLE (slug text, display_name text, bio text, language text, photo_path text, updated_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT ip.slug, ip.display_name, ip.bio, ip.language, ip.photo_path, ip.updated_at
    FROM public.instructor_pages ip
    JOIN public.profiles p ON p.id = ip.user_id
   WHERE ip.is_public AND p.is_instructor
   ORDER BY lower(ip.display_name), ip.slug;
$$;

-- One page, with the ids of the instructor's courses that are published and listed. An unlisted course is
-- only reached by its link, so it is never mentioned here.
CREATE OR REPLACE FUNCTION public.get_instructor_page(p_slug text)
RETURNS TABLE (
  slug text, display_name text, bio text, language text, photo_path text,
  website_url text, social_links text[], course_ids uuid[]
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT ip.slug, ip.display_name, ip.bio, ip.language, ip.photo_path, ip.website_url, ip.social_links,
         ARRAY(
           SELECT c.id
             FROM public.course_instructors ci
             JOIN public.courses c ON c.id = ci.course_id
            WHERE ci.user_id = ip.user_id AND c.is_published AND c.listed
            ORDER BY c.created_at DESC, c.id
         )
    FROM public.instructor_pages ip
    JOIN public.profiles p ON p.id = ip.user_id
   WHERE ip.slug = p_slug AND ip.is_public AND p.is_instructor;
$$;

-- The names to show on a published course's page. An instructor whose page is off is not mentioned.
CREATE OR REPLACE FUNCTION public.get_course_instructor_pages(p_course uuid)
RETURNS TABLE (slug text, display_name text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT ip.slug, ip.display_name
    FROM public.course_instructors ci
    JOIN public.courses c ON c.id = ci.course_id
    JOIN public.instructor_pages ip ON ip.user_id = ci.user_id
    JOIN public.profiles p ON p.id = ip.user_id
   WHERE ci.course_id = p_course AND c.is_published AND ip.is_public AND p.is_instructor
   ORDER BY lower(ip.display_name), ip.slug;
$$;

REVOKE ALL ON FUNCTION public.get_instructor_pages() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.get_instructor_page(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.get_course_instructor_pages(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_instructor_pages() TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_instructor_page(text) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_course_instructor_pages(uuid) TO anon, authenticated, service_role;

-- ── Admin ───────────────────────────────────────────────────────────────────────────────────────
-- An admin can take a page down, but never turn one on or change what it says: there is no UPDATE policy
-- for admins, only this function.
CREATE OR REPLACE FUNCTION public.hide_instructor_page(p_user uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;
  UPDATE public.instructor_pages SET is_public = false WHERE user_id = p_user;
END;
$$;
REVOKE ALL ON FUNCTION public.hide_instructor_page(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.hide_instructor_page(uuid) TO authenticated, service_role;

INSERT INTO public.admin_settings (key, value) VALUES ('schema_version', '20261227150000')
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
