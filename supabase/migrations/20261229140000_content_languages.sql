-- Blog posts, AI drafts, AI proposals and new accounts in every language, as pages and courses since 20261223150000: the language
-- code is checked by format. Which languages a site offers is decided by src/lib/languages.ts and
-- admin_settings.languages, and for the AI tools by the edge function site-mcp.
-- Every existing value ('sv', 'en') fits the format, so no rows change, and the previous version of the site works as before.

ALTER TABLE public.blog_posts DROP CONSTRAINT IF EXISTS blog_posts_lang_check;
ALTER TABLE public.blog_posts ADD CONSTRAINT blog_posts_lang_check
  CHECK (lang ~ '^[a-z]{2}(-[A-Z]{2})?$');

ALTER TABLE public.mcp_proposals DROP CONSTRAINT IF EXISTS mcp_proposals_lang_check;
ALTER TABLE public.mcp_proposals ADD CONSTRAINT mcp_proposals_lang_check
  CHECK (lang ~ '^[a-z]{2}(-[A-Z]{2})?$');

-- Copied from 20261227100000 with every check it had. Only the check of `lang` is new.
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
     OR coalesce(p_draft ->> 'lang', '') !~ '^[a-z]{2}(-[A-Z]{2})?$'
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

-- Copied from 20261229120000 with every check it had. Only the check of `p_lang` is new.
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
     OR coalesce(p_lang, '') !~ '^[a-z]{2}(-[A-Z]{2})?$'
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

-- A new account keeps the language it signed up in, also when that is neither Swedish nor English, and so does the
-- site's default language. Copied from 20261210100000; only the two checks of `lang` are new. A value that is not a
-- language code is never saved: it would break the CHECK on profiles and stop the sign-up.
CREATE OR REPLACE FUNCTION public.handle_new_user() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  lang text;
  c jsonb;
  marketing boolean;
begin
  lang := new.raw_user_meta_data->>'preferred_language';
  if lang is null or lang !~ '^[a-z]{2}(-[A-Z]{2})?$' then
    select value into lang from public.admin_settings where key = 'default_language';
  end if;
  if lang is null or lang !~ '^[a-z]{2}(-[A-Z]{2})?$' then
    lang := 'en';
  end if;
  insert into public.profiles (id, email, name, preferred_language)
  values (new.id, new.email, new.raw_user_meta_data->>'name', lang);

  begin
    c := new.raw_user_meta_data->'consents';
    if jsonb_typeof(c) = 'object' then
      if jsonb_typeof(c->'terms') = 'object' and (c->'terms'->>'accepted') = 'true' then
        insert into public.consents (user_id, type, accepted, consent_text, consent_version)
        values (new.id, 'terms_and_privacy', true,
                left(coalesce(c->'terms'->>'text', ''), 1000),
                left(coalesce(nullif(c->'terms'->>'version', ''), 'v1.0'), 20));
      end if;
      if jsonb_typeof(c->'marketing') = 'object' then
        marketing := (c->'marketing'->>'accepted') = 'true';
        insert into public.consents (user_id, type, accepted, consent_text, consent_version)
        values (new.id, 'marketing', marketing,
                left(coalesce(c->'marketing'->>'text', ''), 1000),
                left(coalesce(nullif(c->'marketing'->>'version', ''), 'v1.0'), 20));
        if marketing then
          insert into public.email_preferences (user_id, category, opted_in)
          values (new.id, 'nyheter', true), (new.id, 'marknadsforing', true), (new.id, 'nykurser', true)
          on conflict (user_id, category) do update set opted_in = true, updated_at = now();
        end if;
      end if;
    end if;
  exception when others then
    raise warning 'handle_new_user: samtyckesloggen kunde inte skrivas för %: %', new.id, sqlerrm;
  end;
  return new;
end;
$$;

INSERT INTO public.admin_settings (key, value) VALUES ('schema_version', '20261229140000')
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
