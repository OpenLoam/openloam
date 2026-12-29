-- SQL test for the changes an AI key proposes to existing pages and posts (migration 20261229120000). Local only:
--   docker exec -i supabase_db_<project_id> psql -U postgres -v ON_ERROR_STOP=1 -X < supabase/tests/mcp_proposals.sql
-- Everything is rolled back. Each check prints "OK ..." or raises.
BEGIN;
CREATE FUNCTION pg_temp.expect(p_what text, p_got text, p_want text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF p_got IS DISTINCT FROM p_want THEN RAISE EXCEPTION 'FAIL %: got %, want %', p_what, p_got, p_want; END IF;
  RAISE NOTICE 'OK %', p_what;
END $$;
-- Row count, or the error code of a statement run as a user. NULL = anon.
CREATE FUNCTION pg_temp.as_user(p_uid uuid, p_sql text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE n int;
BEGIN
  IF p_uid IS NULL THEN PERFORM set_config('request.jwt.claims', '{"role":"anon"}', true); SET LOCAL ROLE anon;
  ELSE PERFORM set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true); SET LOCAL ROLE authenticated; END IF;
  BEGIN EXECUTE p_sql; GET DIAGNOSTICS n = ROW_COUNT; RESET ROLE; PERFORM set_config('request.jwt.claims', '', true); RETURN 'n=' || n;
  EXCEPTION WHEN OTHERS THEN RESET ROLE; PERFORM set_config('request.jwt.claims', '', true); RETURN 'error ' || SQLSTATE; END;
END $$;
CREATE FUNCTION pg_temp.h(k text) RETURNS text LANGUAGE sql AS $$ SELECT encode(sha256(convert_to(k, 'UTF8')), 'hex') $$;

INSERT INTO auth.users (id, email, instance_id, aud, role)
SELECT ('a0000000-0000-4000-8000-00000000000' || n)::uuid, u || '@test.invalid', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated'
  FROM (VALUES (1,'admin'),(2,'instr'),(3,'anna')) v(n, u);
INSERT INTO public.profiles (id, email) SELECT id, email FROM auth.users WHERE email LIKE '%@test.invalid' ON CONFLICT (id) DO NOTHING;
UPDATE public.profiles SET is_admin = true WHERE email = 'admin@test.invalid';
UPDATE public.profiles SET is_instructor = true WHERE email = 'instr@test.invalid';
DELETE FROM public.design_mcp_keys;
DELETE FROM public.pages WHERE system_key = 'start';
\set admin '''a0000000-0000-4000-8000-000000000001'''
\set instr '''a0000000-0000-4000-8000-000000000002'''
\set anna  '''a0000000-0000-4000-8000-000000000003'''

INSERT INTO public.design_mcp_keys (created_by, name, key_hash, expires_at, blog_level, pages_level, read_unpublished)
SELECT :admin, n, pg_temp.h(n), now() + d, b, p, u FROM (VALUES
  ('one', interval '1 day', 'draft', 'draft', true), ('two', interval '1 day', 'draft', 'draft', true),
  ('blind', interval '1 day', 'draft', 'draft', false), ('reader', interval '1 day', 'read', 'read', true),
  ('blogger', interval '1 day', 'draft', 'none', true), ('expired', interval '-1 second', 'draft', 'draft', true)) v(n, d, b, p, u);

CREATE TEMP TABLE t (which text PRIMARY KEY, kind text, id uuid DEFAULT gen_random_uuid());
INSERT INTO t (which, kind) VALUES ('start', 'page'), ('draft page', 'page'), ('future page', 'page'), ('campaign page', 'page'),
  ('post', 'blog'), ('draft post', 'blog'), ('future post', 'blog'), ('ended post', 'blog');
CREATE FUNCTION pg_temp.id(p_which text) RETURNS uuid LANGUAGE sql AS $$ SELECT id FROM t WHERE which = p_which $$;
CREATE FUNCTION pg_temp.kind(p_which text) RETURNS text LANGUAGE sql AS $$ SELECT kind FROM t WHERE which = p_which $$;
INSERT INTO public.campaigns (id, name, slug, title, starts_at, ends_at) VALUES ('c0000000-0000-4000-8000-000000000001', 'C', 'mcp-c', 'C', now(), now() + interval '1 day');
\set blocks '''{"v":2,"blocks":[{"id":"b1","type":"video","props":{"url":"<iframe src=x>"}},{"id":"b2","type":"quotes","props":{"items":[{"text":"Good","name":"Anna","role":"Student"}]}},{"id":"b3","type":"new-one","odd":5}]}'''
INSERT INTO public.pages (id, title, slug, lang, status, system_key, campaign_id, published_at, blocks) VALUES
  (pg_temp.id('start'), 'Home', 'system-start', 'sv', 'published', 'start', NULL, now(), :blocks),
  (pg_temp.id('draft page'), 'Mine', 'mine', 'sv', 'draft', NULL, NULL, NULL, :blocks),
  (pg_temp.id('future page'), 'Later', 'later', 'sv', 'published', NULL, NULL, now() + interval '1 day', :blocks),
  (pg_temp.id('campaign page'), 'Camp', 'kampanj-mcp-c', 'sv', 'published', NULL, 'c0000000-0000-4000-8000-000000000001', now(), :blocks);
INSERT INTO public.blog_posts (id, title, slug, lang, excerpt, body, video_url, is_published, published_at, scheduled_unpublish_at) VALUES
  (pg_temp.id('post'), 'Live', 'live', 'en', 'E', '<p>x</p>', 'https://vimeo.com/1', true, now(), NULL),
  (pg_temp.id('draft post'), 'Mine', 'mine', 'en', NULL, 'x', NULL, false, NULL, NULL),
  (pg_temp.id('future post'), 'Later', 'later', 'en', NULL, 'x', NULL, true, now() + interval '1 day', NULL),
  (pg_temp.id('ended post'), 'Over', 'over', 'en', NULL, 'x', NULL, true, now() - interval '2 days', now() - interval '1 day');

-- What the edge function sends: the original as it is now, and the original with a change.
CREATE FUNCTION pg_temp.base(p_which text) RETURNS jsonb LANGUAGE sql AS $$
  SELECT jsonb_build_object('title', title, 'lang', lang, 'excerpt', excerpt, 'body', body) FROM public.blog_posts WHERE id = pg_temp.id(p_which)
  UNION ALL SELECT jsonb_build_object('title', title, 'lang', lang, 'seo_title', seo_title, 'seo_description', seo_description, 'blocks', blocks) FROM public.pages WHERE id = pg_temp.id(p_which) $$;
CREATE FUNCTION pg_temp.save(p_key text, p_which text, p_over jsonb DEFAULT '{"title":"AI"}', p_lang text DEFAULT NULL, p_visible boolean DEFAULT true, p_base jsonb DEFAULT NULL, p_note text DEFAULT 'Why') RETURNS text LANGUAGE plpgsql AS $$
DECLARE r jsonb; v_hash text := pg_temp.h(p_key); v_base jsonb := coalesce(p_base, pg_temp.base(p_which)); v_id uuid := pg_temp.id(p_which); v_kind text := pg_temp.kind(p_which);
BEGIN
  SET LOCAL ROLE service_role;
  r := public.save_mcp_proposal(v_hash, v_kind, v_id, coalesce(p_lang, v_base ->> 'lang'), v_base, (v_base - 'lang') || p_over, p_note, p_visible);
  RESET ROLE;
  RETURN r ->> 'outcome';
END $$;
CREATE FUNCTION pg_temp.everything() RETURNS text LANGUAGE sql AS $$
  SELECT md5((SELECT string_agg(to_jsonb(p)::text, '' ORDER BY p.id) FROM public.pages p) || (SELECT string_agg(to_jsonb(b)::text, '' ORDER BY b.id) FROM public.blog_posts b)
    || coalesce((SELECT string_agg(to_jsonb(d)::text, '' ORDER BY d.id) FROM public.mcp_drafts d), '')) $$;
CREATE FUNCTION pg_temp.waiting() RETURNS text LANGUAGE sql AS $$ SELECT count(*)::text FROM public.mcp_proposals $$;
CREATE TEMP TABLE before AS SELECT pg_temp.everything() AS state;

-- A proposal is saved next to the original, which is not touched.
SELECT pg_temp.expect('a published built-in page', pg_temp.save('one', 'start'), 'saved');
SELECT pg_temp.expect('a published post', pg_temp.save('one', 'post'), 'saved');
SELECT pg_temp.expect('a person''s unpublished page', pg_temp.save('one', 'draft page'), 'saved');
SELECT pg_temp.expect('a person''s unpublished post', pg_temp.save('one', 'draft post'), 'saved');
SELECT pg_temp.expect('a version in another language', pg_temp.save('one', 'start', '{"title":"Home"}', 'en'), 'saved');
SELECT pg_temp.expect('what is saved', (SELECT format('%s|%s|%s|%s|%s', lang, key_name, note, base = pg_temp.base('start'), content = (base - 'lang') || '{"title":"AI"}') FROM public.mcp_proposals WHERE page_id = pg_temp.id('start') AND lang = 'sv'), 'sv|one|Why|t|t');
SELECT pg_temp.expect('no page, post or mark has changed, and none was created', pg_temp.everything(), (SELECT state FROM before));
SELECT pg_temp.expect('visitors see the original', pg_temp.as_user(NULL, $$SELECT 1 FROM public.pages WHERE system_key = 'start' AND title = 'Home' AND lang = 'sv'$$), 'n=1');
SELECT pg_temp.expect('the log says who and what, without texts', (SELECT string_agg(DISTINCT format('%s %s %s', key_name, action, kind), ',') FROM public.mcp_change_log), 'one proposed blog,one proposed page');

-- One per key, page and language.
SELECT pg_temp.expect('a new one replaces it', pg_temp.save('one', 'start', '{"title":"Second"}'), 'replaced');
SELECT pg_temp.expect('only that language', (SELECT string_agg(lang || ':' || (content ->> 'title'), ',' ORDER BY lang) FROM public.mcp_proposals WHERE page_id = pg_temp.id('start')), 'en:Home,sv:Second');
SELECT pg_temp.expect('another key has its own', pg_temp.save('two', 'start'), 'saved');
SELECT pg_temp.expect('both are there', (SELECT count(*)::text FROM public.mcp_proposals WHERE page_id = pg_temp.id('start') AND lang = 'sv'), '2');

-- The key.
SELECT pg_temp.expect(k || ' (' || w || ') is refused', pg_temp.save(k, w), want)
  FROM (VALUES ('reader', 'post', 'not_allowed'), ('reader', 'start', 'not_allowed'), ('blogger', 'start', 'not_allowed'),
    ('expired', 'post', 'invalid_key'), ('unknown', 'start', 'invalid_key')) v(k, w, want);
UPDATE public.profiles SET is_admin = false WHERE id = :admin;
SELECT pg_temp.expect('a key dies with the admin role', pg_temp.save('one', 'post'), 'invalid_key');
UPDATE public.profiles SET is_admin = true WHERE id = :admin;
UPDATE public.design_mcp_keys SET pages_level = 'read' WHERE name = 'one';
SELECT pg_temp.expect('a lowered level applies at once', pg_temp.save('one', 'start'), 'not_allowed');
UPDATE public.design_mcp_keys SET pages_level = 'draft' WHERE name = 'one';

-- Without "may read unpublished": hidden and missing are the same.
SELECT pg_temp.expect('blind: ' || w, pg_temp.save('blind', w), 'not_found') FROM unnest(ARRAY['draft page', 'future page', 'draft post', 'future post', 'ended post']) w;
SELECT pg_temp.expect('blind: a public ' || w || ' that visitors cannot see now', pg_temp.save('blind', w, p_visible => v), 'not_found') FROM unnest(ARRAY['start', 'post']) w, unnest(ARRAY[false, NULL]) v;
SELECT pg_temp.expect('blind: public ' || w, pg_temp.save('blind', w), 'saved') FROM unnest(ARRAY['start', 'post']) w;
SELECT pg_temp.expect('a hidden row is not told apart by its content', pg_temp.save('blind', 'draft post', p_base => '{"title":"guess","lang":"en"}'), 'not_found');
SELECT pg_temp.expect(k || ': campaign pages are left out', pg_temp.save(k, 'campaign page'), 'not_found') FROM unnest(ARRAY['one', 'blind']) k;
INSERT INTO t VALUES ('nothing', 'page', gen_random_uuid()), ('page as post', 'blog', pg_temp.id('start'));
SELECT pg_temp.expect(w, pg_temp.save('one', w, p_base => '{"title":"x","lang":"sv","blocks":{"v":2,"blocks":[]}}'), 'not_found') FROM unnest(ARRAY['nothing', 'page as post']) w;

-- Made from an older version.
CREATE TEMP TABLE old AS SELECT pg_temp.base('start') AS page, pg_temp.base('post') AS post;
UPDATE public.pages SET seo_title = 'New' WHERE id = pg_temp.id('start');
UPDATE public.blog_posts SET excerpt = 'New' WHERE id = pg_temp.id('post');
SELECT pg_temp.expect('a page changed meanwhile', pg_temp.save('one', 'start', p_base => (SELECT page FROM old)), 'changed');
SELECT pg_temp.expect('a post changed meanwhile', pg_temp.save('one', 'post', p_base => (SELECT post FROM old)), 'changed');
SELECT pg_temp.expect('no original given', (public.save_mcp_proposal(pg_temp.h('one'), 'blog', pg_temp.id('post'), 'en', NULL, '{}', 'x', true)) ->> 'outcome', 'changed');
SELECT pg_temp.expect('the proposal keeps the version it was made from', (SELECT (base = (SELECT page FROM old))::text FROM public.mcp_proposals WHERE page_id = pg_temp.id('start') AND lang = 'en'), 'true');
UPDATE public.mcp_change_log SET created_at = now() - interval '2 hours';

-- The content.
SELECT pg_temp.expect('refused: ' || w || ' ' || over, pg_temp.save('one', w, over::jsonb), 'invalid')
  FROM (VALUES ('post', '{"is_published":true}'), ('post', '{"slug":"x"}'), ('post', '{"lang":"sv"}'), ('post', '{"video_url":null}'), ('post', '{"cover_image_url":"x"}'), ('post', '{"blocks":{}}'),
    ('start', '{"status":"published"}'), ('start', '{"slug":"x"}'), ('start', '{"system_key":"om"}'), ('start', '{"campaign_id":null}'), ('start', '{"og_image_url":"x"}'),
    ('post', '{"title":" "}'), ('post', '{"title":null}'), ('post', '{"body":""}'), ('start', '{"blocks":[]}'), ('start', '{"blocks":null}')) v(w, over);
SELECT pg_temp.expect('a title that is too long', pg_temp.save('one', 'post', jsonb_build_object('title', repeat('x', 201))), 'invalid');
SELECT pg_temp.expect('a post in another language', pg_temp.save('one', 'post', p_lang => 'sv'), 'invalid');
SELECT pg_temp.expect('not a language code', pg_temp.save('one', 'start', p_lang => 'spanish'), 'invalid');
SELECT pg_temp.expect('a version in Spanish', pg_temp.save('one', 'start', p_lang => 'es'), 'saved');
DELETE FROM public.mcp_proposals WHERE lang = 'es';
SELECT pg_temp.expect('no note', pg_temp.save('one', 'start', p_note => NULL), 'invalid');
SELECT pg_temp.expect('a long note', pg_temp.save('one', 'start', p_note => repeat('x', 501)), 'invalid');
SELECT pg_temp.expect('too large', pg_temp.save('one', 'post', jsonb_build_object('body', repeat('x', 500001))), 'too_large');

-- Films and people: those of the original, wherever they stand now, or a film in the known form.
CREATE FUNCTION pg_temp.blocks(b jsonb) RETURNS jsonb LANGUAGE sql AS $$ SELECT jsonb_build_object('blocks', jsonb_build_object('v', 2, 'blocks', b)) $$;
SELECT pg_temp.expect('blocks ' || b, pg_temp.save('two', 'start', pg_temp.blocks(b::jsonb)), want) FROM (VALUES
  ('[{"props":{"url":"<iframe src=x>"}},{"props":{"items":[{"name":"Anna","role":"Student","text":"Other"}]}}]', 'replaced'),
  ('[{"props":{"items":[{"name":"","role":""}],"url":"","videoUrl":"https://vimeo.com/123456789"}}]', 'replaced'),
  ('[{"props":{"url":"https://www.youtube.com/watch?v=dQw4w9WgXcQ"}}]', 'replaced'),
  ('[{"props":{"url":"<iframe src=y>"}}]', 'invalid'), ('[{"props":{"videoUrl":"<iframe src=x>"}}]', 'invalid'),
  ('[{"props":{"url":"https://evil.test/x.mp4"}}]', 'invalid'), ('[{"props":{"url":null}}]', 'invalid'), ('[{"props":{"url":["https://vimeo.com/123456789"]}}]', 'invalid'),
  ('[{"props":{"items":[{"name":"Bo"}]}}]', 'invalid'), ('[{"props":{"items":[{"name":"Anna","role":"Teacher"}]}}]', 'invalid'),
  ('[{"props":{"items":[{"name":"Student"}]}}]', 'invalid'), ('[{"props":{"items":[{"name":"https://vimeo.com/123456789"}]}}]', 'invalid'), ('[{"children":[{"props":{"name":"Bo"}}]}]', 'invalid')) v(b, want);

-- The limits.
UPDATE public.mcp_change_log SET created_at = now() - interval '2 hours';
CREATE FUNCTION pg_temp.many(p_key text, p_n int) RETURNS text LANGUAGE plpgsql AS $$
DECLARE r text; n int := 0;
BEGIN FOR i IN 1..p_n LOOP r := pg_temp.save(p_key, 'post'); IF r IN ('saved', 'replaced') THEN n := n + 1; END IF; END LOOP; RETURN n || ' ' || r; END $$;
SELECT pg_temp.expect('60 an hour', pg_temp.many('one', 61), '60 rate_limited');
SELECT pg_temp.expect('shared with the drafts', (public.save_mcp_draft(pg_temp.h('one'), 'blog', NULL, '{"title":"D","slug":"d","lang":"en","body":"x"}')) ->> 'outcome', 'rate_limited');
UPDATE public.mcp_change_log SET created_at = now() - interval '2 hours';
INSERT INTO t (which, kind) SELECT 'many ' || i, 'blog' FROM generate_series(1, 60) i;
INSERT INTO public.blog_posts (id, title, slug, body) SELECT id, which, replace(which, ' ', '-'), 'x' FROM t WHERE which LIKE 'many %';
SELECT pg_temp.expect('at most 50 waiting', (SELECT string_agg(DISTINCT o, ',') FROM (SELECT pg_temp.save('one', which) o FROM t WHERE which LIKE 'many %') x) || ' ' || pg_temp.waiting(), 'full,saved 50');
UPDATE public.mcp_change_log SET created_at = now() - interval '2 hours';
SELECT pg_temp.expect('its own can still be replaced', pg_temp.save('one', 'post'), 'replaced');
DELETE FROM public.blog_posts WHERE slug LIKE 'many-%';

-- Who may do what.
SELECT pg_temp.expect('admin reads the proposals', (pg_temp.as_user(:admin, 'SELECT 1 FROM public.mcp_proposals') = 'n=' || pg_temp.waiting())::text, 'true');
SELECT pg_temp.expect(who || ' reads and deletes none', pg_temp.as_user(uid::uuid, 'SELECT 1 FROM public.mcp_proposals') || pg_temp.as_user(uid::uuid, 'DELETE FROM public.mcp_proposals'), 'n=0n=0')
  FROM (VALUES ('instructor', :instr), ('participant', :anna)) v(who, uid);
SELECT pg_temp.expect('anon: ' || q, pg_temp.as_user(NULL, q), 'error 42501') FROM unnest(ARRAY['SELECT 1 FROM public.mcp_proposals', 'DELETE FROM public.mcp_proposals']) q;
SELECT pg_temp.expect(coalesce(uid, 'anon') || ': ' || q, pg_temp.as_user(uid::uuid, q), 'error 42501')
  FROM (VALUES (:admin), (:instr), (NULL)) v(uid), unnest(ARRAY[
    $$UPDATE public.mcp_proposals SET content = '{}'$$, $$INSERT INTO public.mcp_proposals (page_id, lang, key_name, base, content) SELECT id, 'sv', 'x', '{}', '{}' FROM public.pages LIMIT 1$$,
    $$SELECT public.save_mcp_proposal('x', 'blog', gen_random_uuid(), 'sv', '{}', '{}', 'x', true)$$]) q;
SELECT pg_temp.expect('service_role has no rights to the table', has_table_privilege('service_role', 'public.mcp_proposals', 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE')::text, 'false');

-- Afterwards.
SELECT pg_temp.expect('admin removes a key', pg_temp.as_user(:admin, $$DELETE FROM public.design_mcp_keys WHERE name = 'two'$$), 'n=1');
SELECT pg_temp.expect('its proposal stays, with the name', (SELECT count(*)::text FROM public.mcp_proposals WHERE key_id IS NULL AND key_name = 'two'), '1');
SELECT pg_temp.expect('admin applies: an ordinary edit', pg_temp.as_user(:admin, $$UPDATE public.pages SET title = 'Second' WHERE id = '$$ || pg_temp.id('start') || $$'$$), 'n=1');
SELECT pg_temp.expect('and removes the proposal', pg_temp.as_user(:admin, $$DELETE FROM public.mcp_proposals WHERE key_name = 'one' AND lang = 'sv' AND page_id = '$$ || pg_temp.id('start') || $$'$$), 'n=1');
SELECT pg_temp.expect('a second time there is nothing left', pg_temp.as_user(:admin, $$DELETE FROM public.mcp_proposals WHERE key_name = 'one' AND lang = 'sv' AND page_id = '$$ || pg_temp.id('start') || $$'$$), 'n=0');
SELECT pg_temp.expect('admin deletes the originals', pg_temp.as_user(:admin, format('DELETE FROM public.pages WHERE id = %L', pg_temp.id('start'))) || pg_temp.as_user(:admin, format('DELETE FROM public.blog_posts WHERE id = %L', pg_temp.id('post'))), 'n=1n=1');
SELECT pg_temp.expect('their proposals go with them', (SELECT count(*)::text FROM public.mcp_proposals WHERE page_id = pg_temp.id('start') OR blog_post_id = pg_temp.id('post')), '0');
ROLLBACK;
