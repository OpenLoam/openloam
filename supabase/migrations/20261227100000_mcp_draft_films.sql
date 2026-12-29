-- an AI key may put a film in its drafts: blog_posts.video_url, and the film fields of the page blocks.
--
-- Only save_mcp_draft changes, copied from 20261226110000 with every check it had. New: the field video_url, and a
-- check that every film is an address on YouTube, Vimeo or Bunny Stream in the form that the edge function builds.
-- The rights are the same as before: only service_role may call it, and a person still publishes.

-- Saves a draft. p_id NULL = a new one; otherwise the draft the key wants to change, or a row to leave a copy of.
-- p_draft is the whole content: { title, slug, lang, excerpt, body, video_url } or
-- { title, slug, lang, seo_title, seo_description, blocks }, already checked and sanitised by the edge function.
-- The film in video_url is optional; without it the draft has none.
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
  -- The only forms that videoAddress() in _shared/videoAddress.ts builds: a film on YouTube, Vimeo or Bunny Stream.
  v_film CONSTANT text := '^(https://www\.youtube\.com/watch\?v=[A-Za-z0-9_-]{11}'
    || '|https://vimeo\.com/[1-9][0-9]{0,11}(/[0-9a-f]{8,20})?'
    || '|https://player\.mediadelivery\.net/embed/[1-9][0-9]{0,9}/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12})$';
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
          WHEN 'blog' THEN ARRAY['title', 'slug', 'lang', 'excerpt', 'body', 'video_url']
          ELSE ARRAY['title', 'slug', 'lang', 'seo_title', 'seo_description', 'blocks'] END))
     OR coalesce(btrim(p_draft ->> 'title'), '') = '' OR length(p_draft ->> 'title') > 200
     OR coalesce(p_draft ->> 'lang', '') NOT IN ('sv', 'en')
     OR v_base IS NULL OR length(v_base) > 100 OR v_base !~ '^[a-z0-9]+(-[a-z0-9]+)*$'
     -- Kept for the rows of the built-in pages and the campaigns.
     OR (p_kind = 'page' AND v_base ~ '^(system|kampanj)(-|$)')
     OR (p_kind = 'blog' AND coalesce(btrim(p_draft ->> 'body'), '') = '')
     OR (p_kind = 'page' AND jsonb_typeof(p_draft -> 'blocks' -> 'blocks') IS DISTINCT FROM 'array')
     OR (p_kind = 'blog' AND p_draft ->> 'video_url' !~ v_film)
     -- The film fields of the blocks (video.url, hero.videoUrl), wherever they are. The other fields of a block are
     -- checked by the edge function only.
     OR (p_kind = 'page' AND EXISTS (
          SELECT 1 FROM unnest(ARRAY['$.**.url', '$.**.videoUrl']::jsonpath[]) p, jsonb_path_query(p_draft -> 'blocks', p) f
           WHERE coalesce(f #>> '{}' <> '' AND f #>> '{}' !~ v_film, true)))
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
             excerpt = p_draft ->> 'excerpt', body = p_draft ->> 'body', video_url = p_draft ->> 'video_url', updated_at = now()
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
    INSERT INTO blog_posts (title, slug, lang, excerpt, body, video_url, is_published, show_on_homepage)
    VALUES (p_draft ->> 'title', v_slug, p_draft ->> 'lang', p_draft ->> 'excerpt', p_draft ->> 'body', p_draft ->> 'video_url', false, false)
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

INSERT INTO public.admin_settings (key, value) VALUES ('schema_version', '20261227100000')
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
