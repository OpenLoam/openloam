-- Blog import, part 3: redirects from old addresses (e.g. WordPress).
--
-- from_path  Normalised old path: `/2019/05/mitt-inlagg`, `/?p=123`.
--            Lower case, without a trailing slash, only the query parameters p/page_id
--            (normalised in the client by src/lib/redirectPath.ts).
-- to_path    Internal target on the site (`/blogg/<slug>`). Never an external address:
--            CHECK denies `//`, `/\` and anything that does not start with `/`, so the table
--            cannot become an open redirect.
--
-- Publicly readable (redirects are looked up by the middleware and the 404 page with the anon key);
-- only admin writes. The content is old and new public addresses.

CREATE TABLE IF NOT EXISTS public.blog_redirects (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  from_path text NOT NULL,
  to_path text NOT NULL,
  post_id uuid REFERENCES public.blog_posts(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT blog_redirects_from_path_key UNIQUE (from_path),
  CONSTRAINT blog_redirects_from_path_format CHECK (
    char_length(from_path) BETWEEN 2 AND 500
    AND from_path ~ '^/[^/\\]'
    AND from_path = lower(from_path)
    AND from_path !~ '[[:space:][:cntrl:]#]'
  ),
  CONSTRAINT blog_redirects_to_path_format CHECK (
    char_length(to_path) BETWEEN 1 AND 500
    AND (to_path = '/' OR to_path ~ '^/[^/\\]')
    AND to_path !~ '[[:space:][:cntrl:]\\]'
  ),
  CONSTRAINT blog_redirects_no_self CHECK (from_path <> lower(to_path))
);

CREATE INDEX IF NOT EXISTS blog_redirects_post_id_idx ON public.blog_redirects (post_id);

ALTER TABLE public.blog_redirects ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS blog_redirects_select_all ON public.blog_redirects;
CREATE POLICY blog_redirects_select_all ON public.blog_redirects
  FOR SELECT TO anon, authenticated
  USING (true);

DROP POLICY IF EXISTS blog_redirects_insert_admin ON public.blog_redirects;
CREATE POLICY blog_redirects_insert_admin ON public.blog_redirects
  FOR INSERT TO authenticated
  WITH CHECK ((SELECT public.is_admin()));

DROP POLICY IF EXISTS blog_redirects_update_admin ON public.blog_redirects;
CREATE POLICY blog_redirects_update_admin ON public.blog_redirects
  FOR UPDATE TO authenticated
  USING ((SELECT public.is_admin()))
  WITH CHECK ((SELECT public.is_admin()));

DROP POLICY IF EXISTS blog_redirects_delete_admin ON public.blog_redirects;
CREATE POLICY blog_redirects_delete_admin ON public.blog_redirects
  FOR DELETE TO authenticated
  USING ((SELECT public.is_admin()));

GRANT SELECT ON TABLE public.blog_redirects TO anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.blog_redirects TO authenticated;
GRANT ALL ON TABLE public.blog_redirects TO service_role;

INSERT INTO public.admin_settings (key, value) VALUES ('schema_version', '20261211130000')
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
