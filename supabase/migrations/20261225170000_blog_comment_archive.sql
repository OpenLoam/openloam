-- Blog import, part 5: a read-only archive of comments from the previous blog.
-- Decisions by the maintainer 2026-12-07 in the issue:
--   * Only approved comments, anonymised: no name, email, IP address, web address or user agent is
--     ever read by the import, and there is no column for them. `role` says whether the text was
--     written by a reader or by the post's author.
--   * Plain text, never HTML.
--   * On by default. Can be switched off per post (blog_posts.show_comment_archive) and for the whole
--     site (admin_settings.blog_comment_archive = {"v":1,"enabled":false}).
--
-- Both switches are enforced here and not only in the interface: a switched-off archive cannot be read
-- through the API either. Nobody can change a comment (no UPDATE right or policy); admin can delete it.

ALTER TABLE public.blog_posts
  ADD COLUMN IF NOT EXISTS show_comment_archive boolean NOT NULL DEFAULT true;

CREATE TABLE IF NOT EXISTS public.blog_comment_archive (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  post_id uuid NOT NULL REFERENCES public.blog_posts(id) ON DELETE CASCADE,
  -- The comment this is a reply to. The import keeps one level: a reply always points to the first comment of its thread.
  parent_id uuid,
  -- NULL = the source has no date.
  posted_at timestamptz,
  body text NOT NULL,
  role text NOT NULL DEFAULT 'reader',
  -- The comment's number in the source; the same comment cannot be saved twice on a post.
  source_id text NOT NULL,
  -- The same limit as MAX_COMMENT_CHARS in src/lib/blogExport/wxrComments.ts.
  CONSTRAINT blog_comment_archive_body_length CHECK (char_length(body) BETWEEN 1 AND 10000),
  CONSTRAINT blog_comment_archive_role CHECK (role IN ('reader', 'author')),
  CONSTRAINT blog_comment_archive_source_id_length CHECK (char_length(source_id) BETWEEN 1 AND 100),
  CONSTRAINT blog_comment_archive_not_own_parent CHECK (parent_id <> id),
  CONSTRAINT blog_comment_archive_source_key UNIQUE (post_id, source_id),
  -- Target for the foreign key below: a reply always belongs to the same post as its parent.
  CONSTRAINT blog_comment_archive_post_id_id_key UNIQUE (post_id, id),
  -- A single comment can be deleted: its replies stay and stand on their own.
  CONSTRAINT blog_comment_archive_parent_fkey FOREIGN KEY (post_id, parent_id)
    REFERENCES public.blog_comment_archive (post_id, id) ON DELETE SET NULL (parent_id)
);

CREATE INDEX IF NOT EXISTS blog_comment_archive_parent_idx ON public.blog_comment_archive (post_id, parent_id);

-- The switch for the whole site. Crash-safe like the parser in src/lib/blogCommentArchive.ts (keep in sync):
-- missing, broken or unknown version ⇒ on; only an explicit false turns it off.
-- SECURITY INVOKER: reads admin_settings, which is publicly readable.
CREATE OR REPLACE FUNCTION public.blog_comment_archive_enabled() RETURNS boolean
LANGUAGE plpgsql STABLE SET search_path = '' AS $$
DECLARE
  v_raw text;
  v_json jsonb;
BEGIN
  SELECT s.value INTO v_raw FROM public.admin_settings s WHERE s.key = 'blog_comment_archive';
  IF v_raw IS NULL THEN RETURN true; END IF;
  BEGIN
    v_json := v_raw::jsonb;
  EXCEPTION WHEN others THEN
    RETURN true;
  END;
  RETURN NOT coalesce(v_json->'v' = '1'::jsonb AND v_json->'enabled' = 'false'::jsonb, false);
END;
$$;
REVOKE ALL ON FUNCTION public.blog_comment_archive_enabled() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.blog_comment_archive_enabled() TO anon, authenticated, service_role;

ALTER TABLE public.blog_comment_archive ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS blog_comment_archive_select_public ON public.blog_comment_archive;
-- "Published" is the same condition as in the policy on blog_posts: scheduled posts are not published
-- until the cron job sets is_published.
CREATE POLICY blog_comment_archive_select_public ON public.blog_comment_archive
  FOR SELECT TO anon, authenticated
  USING (
    (SELECT public.blog_comment_archive_enabled())
    AND EXISTS (
      SELECT 1 FROM public.blog_posts p
       WHERE p.id = blog_comment_archive.post_id AND p.is_published = true AND p.show_comment_archive
    )
  );

DROP POLICY IF EXISTS blog_comment_archive_select_admin ON public.blog_comment_archive;
CREATE POLICY blog_comment_archive_select_admin ON public.blog_comment_archive
  FOR SELECT TO authenticated
  USING ((SELECT public.is_admin()));

DROP POLICY IF EXISTS blog_comment_archive_insert_admin ON public.blog_comment_archive;
CREATE POLICY blog_comment_archive_insert_admin ON public.blog_comment_archive
  FOR INSERT TO authenticated
  WITH CHECK ((SELECT public.is_admin()));

DROP POLICY IF EXISTS blog_comment_archive_delete_admin ON public.blog_comment_archive;
CREATE POLICY blog_comment_archive_delete_admin ON public.blog_comment_archive
  FOR DELETE TO authenticated
  USING ((SELECT public.is_admin()));

-- No UPDATE, neither right nor policy: the archive is read-only.
REVOKE ALL ON TABLE public.blog_comment_archive FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.blog_comment_archive TO anon;
GRANT SELECT, INSERT, DELETE ON TABLE public.blog_comment_archive TO authenticated;
GRANT ALL ON TABLE public.blog_comment_archive TO service_role;

INSERT INTO public.admin_settings (key, value) VALUES ('schema_version', '20261225170000')
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
