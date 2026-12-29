-- an AI key may leave a proposed change to an existing page or blog post. An admin applies or discards it.
--
-- The rules are enforced here, in the same transaction as the write, not in the edge function:
--   * save_mcp_proposal writes to mcp_proposals and the change log, and to nothing else. It never touches the page
--     or the post, so no proposal can change what visitors see
--   * only an admin reads a proposal (it holds unpublished text), and only an admin removes one
--   * the proposal must be made from the row as it is now; the row as it was is kept next to it (`base`), so that
--     admin can tell when somebody has changed the page since
--   * films and the names of quoted people can only be those of the original, or a film in the form that the edge
--     function builds (as in 20261227100000)
--   * pages that belong to a campaign are left out
-- Applying is not a function: admin loads the proposal into the editor and saves it as any other edit.

CREATE TABLE IF NOT EXISTS public.mcp_proposals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- The page or post it was made from. Deleted with it.
  blog_post_id uuid REFERENCES public.blog_posts(id) ON DELETE CASCADE,
  page_id uuid REFERENCES public.pages(id) ON DELETE CASCADE,
  -- The language it is for. Another one than base ->> 'lang' = a language version of the page that did not exist, or
  -- that the key could not see.
  lang text NOT NULL CHECK (lang IN ('sv', 'en')),
  -- NULL when the key has been removed; the name is copied so that admin still sees who left the proposal.
  key_id uuid REFERENCES public.design_mcp_keys(id) ON DELETE SET NULL,
  key_name text NOT NULL,
  -- { title, lang, excerpt, body } or { title, lang, seo_title, seo_description, blocks }: the original when the proposal was made.
  base jsonb NOT NULL,
  -- The same fields without lang: the whole new version.
  content jsonb NOT NULL,
  note text NOT NULL DEFAULT '' CHECK (char_length(note) <= 500),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT mcp_proposals_one_item CHECK (num_nonnulls(blog_post_id, page_id) = 1),
  -- A key has one proposal per page and language: a new one replaces it.
  CONSTRAINT mcp_proposals_one_per_post UNIQUE (blog_post_id, key_id, lang),
  CONSTRAINT mcp_proposals_one_per_page UNIQUE (page_id, key_id, lang)
);
CREATE INDEX IF NOT EXISTS mcp_proposals_key ON public.mcp_proposals (key_id);

ALTER TABLE public.mcp_proposals ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Admin reads AI proposals" ON public.mcp_proposals;
DROP POLICY IF EXISTS "Admin deletes AI proposals" ON public.mcp_proposals;
CREATE POLICY "Admin reads AI proposals" ON public.mcp_proposals
  FOR SELECT TO authenticated USING ((SELECT public.is_admin()));
CREATE POLICY "Admin deletes AI proposals" ON public.mcp_proposals
  FOR DELETE TO authenticated USING ((SELECT public.is_admin()));
-- Written only by the function below, not even by service_role, which has no use for reading them either.
REVOKE ALL ON public.mcp_proposals FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, DELETE ON public.mcp_proposals TO authenticated;

ALTER TABLE public.mcp_change_log DROP CONSTRAINT IF EXISTS mcp_change_log_action_check;
ALTER TABLE public.mcp_change_log
  ADD CONSTRAINT mcp_change_log_action_check CHECK (action IN ('created', 'updated', 'copied', 'proposed'));

-- Saves a proposal for the page or post p_id. p_lang: the language it is for; a post has only its own.
-- p_base: the original as the edge function read it, in the form of mcp_proposals.base. If the row is not like that
-- any longer the answer is 'changed', so nothing is ever proposed on top of a version that the caller has not seen.
-- p_content: { title, excerpt, body } or { title, seo_title, seo_description, blocks }, already checked, sanitised and
-- completed with what the assistant may not write.
-- p_visible: as in save_mcp_draft. It can only take access away; the row itself is checked here as well.
-- Answers { outcome }: saved, replaced; or, with nothing written: invalid_key, not_allowed, rate_limited, too_large,
-- invalid, not_found, changed, full.
CREATE OR REPLACE FUNCTION public.save_mcp_proposal(
  p_hash text, p_kind text, p_id uuid, p_lang text, p_base jsonb, p_content jsonb, p_note text, p_visible boolean DEFAULT false
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_key design_mcp_keys;
  v_post blog_posts;
  v_page pages;
  v_public boolean;
  v_base jsonb;
  v_replaced boolean;
  -- The same forms as in save_mcp_draft: a film on YouTube, Vimeo or Bunny Stream.
  v_film CONSTANT text := '^(https://www\.youtube\.com/watch\?v=[A-Za-z0-9_-]{11}'
    || '|https://vimeo\.com/[1-9][0-9]{0,11}(/[0-9a-f]{8,20})?'
    || '|https://player\.mediadelivery\.net/embed/[1-9][0-9]{0,9}/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12})$';
BEGIN
  IF p_kind IS NULL OR p_kind NOT IN ('blog', 'page') THEN RAISE EXCEPTION 'Unknown kind'; END IF;

  -- The key row is locked first, as in save_mcp_draft: one save at a time, and a lowered level applies at once.
  SELECT k.* INTO v_key FROM design_mcp_keys k JOIN profiles p ON p.id = k.created_by
   WHERE k.key_hash = p_hash AND k.expires_at > now() AND p.is_admin
     FOR UPDATE OF k;
  IF NOT FOUND THEN RETURN '{"outcome":"invalid_key"}'; END IF;
  IF (CASE p_kind WHEN 'blog' THEN v_key.blog_level ELSE v_key.pages_level END) <> 'draft' THEN
    RETURN '{"outcome":"not_allowed"}';
  END IF;
  -- Shared with the drafts.
  IF (SELECT count(*) FROM mcp_change_log WHERE key_id = v_key.id AND created_at > now() - interval '1 hour') >= 60 THEN
    RETURN '{"outcome":"rate_limited"}';
  END IF;
  IF octet_length(p_content::text) > 500000 THEN RETURN '{"outcome":"too_large"}'; END IF;

  -- The row cannot change or disappear until the proposal is saved.
  IF p_kind = 'blog' THEN
    SELECT * INTO v_post FROM blog_posts WHERE id = p_id FOR SHARE;
    IF NOT FOUND THEN RETURN '{"outcome":"not_found"}'; END IF;
    v_public := v_post.is_published IS TRUE AND coalesce(v_post.published_at <= now(), true)
      AND coalesce(v_post.scheduled_unpublish_at > now(), true);
    v_base := jsonb_build_object('title', v_post.title, 'lang', v_post.lang, 'excerpt', v_post.excerpt, 'body', v_post.body);
  ELSE
    SELECT * INTO v_page FROM pages WHERE id = p_id AND campaign_id IS NULL FOR SHARE;
    IF NOT FOUND THEN RETURN '{"outcome":"not_found"}'; END IF;
    v_public := v_page.status = 'published' AND coalesce(v_page.published_at <= now(), true);
    v_base := jsonb_build_object('title', v_page.title, 'lang', v_page.lang, 'seo_title', v_page.seo_title,
      'seo_description', v_page.seo_description, 'blocks', v_page.blocks);
  END IF;
  -- What the key may not read gives the same answer as what does not exist.
  IF NOT ((v_public AND p_visible IS TRUE) OR v_key.read_unpublished) THEN RETURN '{"outcome":"not_found"}'; END IF;
  IF p_base IS DISTINCT FROM v_base THEN RETURN '{"outcome":"changed"}'; END IF;

  -- Only these fields exist, so the address, the status, dates, the film of a post and the like are never part of a proposal.
  IF jsonb_typeof(p_content) IS DISTINCT FROM 'object'
     OR EXISTS (SELECT 1 FROM jsonb_object_keys(p_content) f WHERE f <> ALL (CASE p_kind
          WHEN 'blog' THEN ARRAY['title', 'excerpt', 'body']
          ELSE ARRAY['title', 'seo_title', 'seo_description', 'blocks'] END))
     OR coalesce(btrim(p_content ->> 'title'), '') = ''
     OR (length(p_content ->> 'title') > 200 AND p_content -> 'title' <> v_base -> 'title')
     OR coalesce(p_lang, '') NOT IN ('sv', 'en')
     OR p_note IS NULL OR char_length(p_note) > 500
     OR (p_kind = 'blog' AND (p_lang <> v_post.lang OR coalesce(btrim(p_content ->> 'body'), '') = ''))
     OR (p_kind = 'page' AND jsonb_typeof(p_content -> 'blocks' -> 'blocks') IS DISTINCT FROM 'array')
     -- The film fields and the people behind the quotes: from the original, or empty. A film may also be a new one.
     OR (p_kind = 'page' AND EXISTS (
          SELECT 1 FROM unnest(ARRAY['$.**.url', '$.**.videoUrl', '$.**.name', '$.**.role']::jsonpath[]) WITH ORDINALITY AS a(p, n),
                 jsonb_path_query(p_content -> 'blocks', a.p) f
           WHERE f <> '""'
             AND NOT (a.n <= 2 AND jsonb_typeof(f) = 'string' AND f #>> '{}' ~ v_film)
             AND NOT EXISTS (SELECT 1 FROM jsonb_path_query(v_page.blocks, a.p) o WHERE o = f)))
  THEN RETURN '{"outcome":"invalid"}'; END IF;

  PERFORM pg_advisory_xact_lock(hashtext('mcp_proposals'));
  DELETE FROM mcp_proposals WHERE key_id = v_key.id AND lang = p_lang AND coalesce(blog_post_id, page_id) = p_id;
  v_replaced := FOUND;
  IF NOT v_replaced AND (SELECT count(*) FROM mcp_proposals) >= 50 THEN RETURN '{"outcome":"full"}'; END IF;
  INSERT INTO mcp_proposals (blog_post_id, page_id, lang, key_id, key_name, base, content, note)
  VALUES (CASE p_kind WHEN 'blog' THEN p_id END, CASE p_kind WHEN 'page' THEN p_id END, p_lang, v_key.id, v_key.name, v_base, p_content, p_note);

  DELETE FROM mcp_change_log WHERE created_at < now() - interval '1 year';
  INSERT INTO mcp_change_log (key_id, key_name, action, kind, item_id) VALUES (v_key.id, v_key.name, 'proposed', p_kind, p_id);
  RETURN jsonb_build_object('outcome', CASE WHEN v_replaced THEN 'replaced' ELSE 'saved' END);
END;
$$;
REVOKE EXECUTE ON FUNCTION public.save_mcp_proposal(text, text, uuid, text, jsonb, jsonb, text, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.save_mcp_proposal(text, text, uuid, text, jsonb, jsonb, text, boolean) TO service_role;

INSERT INTO public.admin_settings (key, value) VALUES ('schema_version', '20261229120000')
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
