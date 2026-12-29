-- an AI key may leave drafts of blog posts and pages. A person publishes.
--
-- The rules are enforced here, in the same transaction as the write (save_mcp_draft), not in the edge function:
--   * a row is only ever created as a draft, and no parameter can publish or schedule it
--   * a key may change a draft only if that same key created it and nobody else has touched it since
--   * anything else (written or edited by a person, linked to a campaign, ever published, another key's, or a row
--     from before this migration) is left alone, and the text is saved as a new draft
--
-- "Touched" is recorded by triggers on the tables, whoever writes and however: every UPDATE sets taken_over_at,
-- for good. save_mcp_draft clears the mark that its own UPDATE made, while it holds the locks on both rows.
-- Publishing is an UPDATE, so a post that has been published and unpublished again stays taken over.

ALTER TABLE public.design_mcp_keys
  DROP CONSTRAINT IF EXISTS mcp_keys_blog_level, DROP CONSTRAINT IF EXISTS mcp_keys_pages_level;
ALTER TABLE public.design_mcp_keys
  ADD CONSTRAINT mcp_keys_blog_level CHECK (blog_level IN ('none', 'read', 'draft')),
  ADD CONSTRAINT mcp_keys_pages_level CHECK (pages_level IN ('none', 'read', 'draft'));

-- Which posts and pages an AI key created. A row that is not here was written by a person.
CREATE TABLE IF NOT EXISTS public.mcp_drafts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  blog_post_id uuid UNIQUE REFERENCES public.blog_posts(id) ON DELETE CASCADE,
  page_id uuid UNIQUE REFERENCES public.pages(id) ON DELETE CASCADE,
  -- NULL when the key has been removed: then no key may change the draft.
  key_id uuid REFERENCES public.design_mcp_keys(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  -- Set for good the first time anyone but the key itself changes the post or page.
  taken_over_at timestamptz,
  CONSTRAINT mcp_drafts_one_item CHECK (num_nonnulls(blog_post_id, page_id) = 1)
);
CREATE INDEX IF NOT EXISTS mcp_drafts_key ON public.mcp_drafts (key_id);

-- What each key changed. No titles or texts: only which key, what it did, and to which row. The name and id of the
-- key are copied, so that the entry still says which key it was when the key has been removed or has expired.
CREATE TABLE IF NOT EXISTS public.mcp_change_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  key_id uuid NOT NULL,
  key_name text NOT NULL,
  action text NOT NULL CHECK (action IN ('created', 'updated', 'copied')),
  kind text NOT NULL CHECK (kind IN ('blog', 'page')),
  -- No foreign keys: the entry stays when the draft or the key is deleted.
  item_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS mcp_change_log_key ON public.mcp_change_log (key_id, created_at);
CREATE INDEX IF NOT EXISTS mcp_change_log_created ON public.mcp_change_log (created_at);

ALTER TABLE public.mcp_drafts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mcp_change_log ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Admin reads AI drafts" ON public.mcp_drafts;
DROP POLICY IF EXISTS "Admin reads the AI change log" ON public.mcp_change_log;
CREATE POLICY "Admin reads AI drafts" ON public.mcp_drafts
  FOR SELECT TO authenticated USING ((SELECT public.is_admin()));
CREATE POLICY "Admin reads the AI change log" ON public.mcp_change_log
  FOR SELECT TO authenticated USING ((SELECT public.is_admin()));
-- Written only by the functions below, not even by service_role.
REVOKE ALL ON public.mcp_drafts, public.mcp_change_log FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.mcp_drafts, public.mcp_change_log TO authenticated, service_role;

-- SECURITY DEFINER: whoever changes a post or page may not write to mcp_drafts.
CREATE OR REPLACE FUNCTION public.mark_mcp_draft_taken_over() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF TG_TABLE_NAME = 'pages' THEN
    UPDATE mcp_drafts SET taken_over_at = now() WHERE page_id = NEW.id AND taken_over_at IS NULL;
  ELSIF TG_TABLE_NAME = 'blog_posts' THEN
    UPDATE mcp_drafts SET taken_over_at = now() WHERE blog_post_id = NEW.id AND taken_over_at IS NULL;
  ELSIF TG_TABLE_NAME = 'blog_post_tags' THEN
    UPDATE mcp_drafts SET taken_over_at = now()
     WHERE blog_post_id IN (NEW.post_id, OLD.post_id) AND taken_over_at IS NULL;
  -- A campaign publishes its posts by itself when it starts (process_campaign_lifecycle).
  ELSIF NEW.item_type = 'blog_post' THEN
    UPDATE mcp_drafts SET taken_over_at = now() WHERE blog_post_id = NEW.item_id AND taken_over_at IS NULL;
  END IF;
  RETURN NULL;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.mark_mcp_draft_taken_over() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS mcp_draft_taken_over ON public.blog_posts;
CREATE TRIGGER mcp_draft_taken_over AFTER UPDATE ON public.blog_posts
  FOR EACH ROW EXECUTE FUNCTION public.mark_mcp_draft_taken_over();
DROP TRIGGER IF EXISTS mcp_draft_taken_over ON public.pages;
CREATE TRIGGER mcp_draft_taken_over AFTER UPDATE ON public.pages
  FOR EACH ROW EXECUTE FUNCTION public.mark_mcp_draft_taken_over();
DROP TRIGGER IF EXISTS mcp_draft_taken_over ON public.blog_post_tags;
CREATE TRIGGER mcp_draft_taken_over AFTER INSERT OR UPDATE OR DELETE ON public.blog_post_tags
  FOR EACH ROW EXECUTE FUNCTION public.mark_mcp_draft_taken_over();
DROP TRIGGER IF EXISTS mcp_draft_taken_over ON public.campaign_items;
CREATE TRIGGER mcp_draft_taken_over AFTER INSERT OR UPDATE ON public.campaign_items
  FOR EACH ROW EXECUTE FUNCTION public.mark_mcp_draft_taken_over();

-- Saves a draft. p_id NULL = a new one; otherwise the draft the key wants to change, or a row to leave a copy of.
-- p_draft is the whole content: { title, slug, lang, excerpt, body } or
-- { title, slug, lang, seo_title, seo_description, blocks }, already checked and sanitised by the edge function.
-- p_visible: visitors can see the row p_id right now, worked out by the edge function with the same checks as its read
-- tools (closed site, module that is off). It can only take access away; the row itself is checked here as well.
-- Answers { outcome, id, slug }; slug only to a key that may read unpublished content, because a number at the end
-- reveals that a hidden row has the address. Outcomes: created, updated, copied; or, with nothing written: invalid_key,
-- not_allowed, rate_limited, too_large, invalid, not_found, full.
CREATE OR REPLACE FUNCTION public.save_mcp_draft(p_hash text, p_kind text, p_id uuid, p_draft jsonb, p_visible boolean DEFAULT false) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_key design_mcp_keys;
  v_post blog_posts;
  v_page pages;
  v_mark mcp_drafts;
  v_found boolean := false;
  v_public boolean := false;
  v_untouched boolean := false;
  v_mine boolean;
  v_action text := 'created';
  v_id uuid;
  v_base text := p_draft ->> 'slug';
  v_slug text := p_draft ->> 'slug';
  n integer := 1;
BEGIN
  IF p_kind IS NULL OR p_kind NOT IN ('blog', 'page') THEN RAISE EXCEPTION 'Unknown kind'; END IF;

  -- The key row is locked first, so one key saves one draft at a time and a level that is lowered applies at once.
  SELECT k.* INTO v_key FROM design_mcp_keys k JOIN profiles p ON p.id = k.created_by
   WHERE k.key_hash = p_hash AND k.expires_at > now() AND p.is_admin
     FOR UPDATE OF k;
  IF NOT FOUND THEN RETURN '{"outcome":"invalid_key"}'; END IF;
  IF (CASE p_kind WHEN 'blog' THEN v_key.blog_level ELSE v_key.pages_level END) <> 'draft' THEN
    RETURN '{"outcome":"not_allowed"}';
  END IF;
  IF (SELECT count(*) FROM mcp_change_log WHERE key_id = v_key.id AND created_at > now() - interval '1 hour') >= 60 THEN
    RETURN '{"outcome":"rate_limited"}';
  END IF;
  IF octet_length(p_draft::text) > 500000 THEN RETURN '{"outcome":"too_large"}'; END IF;
  -- Only these fields exist. `is_published`, `status`, dates and the like can never be sent in.
  IF jsonb_typeof(p_draft) IS DISTINCT FROM 'object'
     OR EXISTS (SELECT 1 FROM jsonb_object_keys(p_draft) f WHERE f <> ALL (CASE p_kind
          WHEN 'blog' THEN ARRAY['title', 'slug', 'lang', 'excerpt', 'body']
          ELSE ARRAY['title', 'slug', 'lang', 'seo_title', 'seo_description', 'blocks'] END))
     OR coalesce(btrim(p_draft ->> 'title'), '') = '' OR length(p_draft ->> 'title') > 200
     OR coalesce(p_draft ->> 'lang', '') NOT IN ('sv', 'en')
     OR v_base IS NULL OR length(v_base) > 100 OR v_base !~ '^[a-z0-9]+(-[a-z0-9]+)*$'
     -- Kept for the rows of the built-in pages and the campaigns.
     OR (p_kind = 'page' AND v_base ~ '^(system|kampanj)(-|$)')
     OR (p_kind = 'blog' AND coalesce(btrim(p_draft ->> 'body'), '') = '')
     OR (p_kind = 'page' AND jsonb_typeof(p_draft -> 'blocks' -> 'blocks') IS DISTINCT FROM 'array')
  THEN RETURN '{"outcome":"invalid"}'; END IF;

  IF p_id IS NOT NULL THEN
    -- Same order as everyone else who changes a post: the row itself first, then its mark.
    IF p_kind = 'blog' THEN
      SELECT * INTO v_post FROM blog_posts WHERE id = p_id FOR UPDATE;
      v_found := FOUND;
      v_public := v_post.is_published IS TRUE AND coalesce(v_post.published_at <= now(), true)
        AND coalesce(v_post.scheduled_unpublish_at > now(), true);
      v_untouched := v_post.is_published IS NOT TRUE AND v_post.published_at IS NULL AND v_post.scheduled_publish_at IS NULL;
      SELECT * INTO v_mark FROM mcp_drafts WHERE blog_post_id = p_id FOR UPDATE;
    ELSE
      SELECT * INTO v_page FROM pages WHERE id = p_id AND campaign_id IS NULL FOR UPDATE;
      v_found := FOUND;
      v_public := v_page.status = 'published' AND coalesce(v_page.published_at <= now(), true);
      v_untouched := v_page.status = 'draft' AND v_page.published_at IS NULL AND v_page.system_key IS NULL;
      SELECT * INTO v_mark FROM mcp_drafts WHERE page_id = p_id FOR UPDATE;
    END IF;
    v_mine := coalesce(v_mark.key_id = v_key.id, false);
    -- What the key may not read gives the same answer as what does not exist.
    IF NOT v_found OR NOT (v_mine OR (v_public AND p_visible IS TRUE) OR v_key.read_unpublished) THEN RETURN '{"outcome":"not_found"}'; END IF;
    v_action := CASE WHEN v_mine AND v_mark.taken_over_at IS NULL AND v_untouched THEN 'updated' ELSE 'copied' END;
  END IF;

  IF v_action <> 'updated' THEN
    PERFORM pg_advisory_xact_lock(hashtext('mcp_drafts'));
    IF (SELECT count(*) FROM mcp_drafts WHERE taken_over_at IS NULL) >= 100 THEN RETURN '{"outcome":"full"}'; END IF;
  END IF;

  -- A free address: my-post, my-post-2, …
  LOOP
    EXIT WHEN CASE p_kind
      WHEN 'blog' THEN NOT EXISTS (SELECT 1 FROM blog_posts b
        WHERE b.slug = v_slug AND NOT (v_action = 'updated' AND b.id = p_id))
      ELSE NOT EXISTS (SELECT 1 FROM pages g
        WHERE g.slug = v_slug AND g.lang = p_draft ->> 'lang' AND NOT (v_action = 'updated' AND g.id = p_id))
    END;
    n := n + 1;
    v_slug := rtrim(left(v_base, 94), '-') || '-' || n;
  END LOOP;

  IF v_action = 'updated' THEN
    v_id := p_id;
    IF p_kind = 'blog' THEN
      UPDATE blog_posts SET title = p_draft ->> 'title', slug = v_slug, lang = p_draft ->> 'lang',
             excerpt = p_draft ->> 'excerpt', body = p_draft ->> 'body', updated_at = now()
       WHERE id = p_id;
    ELSE
      UPDATE pages SET title = p_draft ->> 'title', slug = v_slug, lang = p_draft ->> 'lang',
             seo_title = p_draft ->> 'seo_title', seo_description = p_draft ->> 'seo_description', blocks = p_draft -> 'blocks'
       WHERE id = p_id;
    END IF;
    -- The trigger has just marked the draft because of the UPDATE above. It was unmarked before, and both rows
    -- have been locked since that was read, so this can only remove our own mark.
    UPDATE mcp_drafts SET taken_over_at = NULL WHERE id = v_mark.id;
  ELSIF p_kind = 'blog' THEN
    INSERT INTO blog_posts (title, slug, lang, excerpt, body, is_published, show_on_homepage)
    VALUES (p_draft ->> 'title', v_slug, p_draft ->> 'lang', p_draft ->> 'excerpt', p_draft ->> 'body', false, false)
    RETURNING id INTO v_id;
    INSERT INTO mcp_drafts (blog_post_id, key_id) VALUES (v_id, v_key.id);
  ELSE
    INSERT INTO pages (title, slug, lang, seo_title, seo_description, blocks, status)
    VALUES (p_draft ->> 'title', v_slug, p_draft ->> 'lang', p_draft ->> 'seo_title', p_draft ->> 'seo_description', p_draft -> 'blocks', 'draft')
    RETURNING id INTO v_id;
    INSERT INTO mcp_drafts (page_id, key_id) VALUES (v_id, v_key.id);
  END IF;

  DELETE FROM mcp_change_log WHERE created_at < now() - interval '1 year';
  INSERT INTO mcp_change_log (key_id, key_name, action, kind, item_id) VALUES (v_key.id, v_key.name, v_action, p_kind, v_id);
  RETURN jsonb_build_object('outcome', v_action, 'id', v_id)
    || CASE WHEN v_key.read_unpublished THEN jsonb_build_object('slug', v_slug) ELSE '{}' END;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.save_mcp_draft(text, text, uuid, jsonb, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.save_mcp_draft(text, text, uuid, jsonb, boolean) TO service_role;

INSERT INTO public.admin_settings (key, value) VALUES ('schema_version', '20261226110000')
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
