-- SQL test for the drafts an AI key leaves (migrations 20261226110000 and 20261227100000). Local only:
--   docker exec -i supabase_db_<project_id> psql -U postgres -v ON_ERROR_STOP=1 -X < supabase/tests/mcp_drafts.sql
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
\set admin '''a0000000-0000-4000-8000-000000000001'''
\set instr '''a0000000-0000-4000-8000-000000000002'''
\set anna  '''a0000000-0000-4000-8000-000000000003'''

INSERT INTO public.design_mcp_keys (created_by, name, key_hash, expires_at, blog_level, pages_level, read_unpublished)
SELECT :admin, n, pg_temp.h(n), now() + d, b, p, u FROM (VALUES
  ('one', interval '1 day', 'draft', 'draft', true), ('two', interval '1 day', 'draft', 'draft', true),
  ('blind', interval '1 day', 'draft', 'draft', false), ('reader', interval '1 day', 'read', 'read', true),
  ('blogger', interval '1 day', 'draft', 'none', true), ('expired', interval '-1 second', 'draft', 'draft', true)) v(n, d, b, p, u);

CREATE FUNCTION pg_temp.blog(over jsonb DEFAULT '{}') RETURNS jsonb LANGUAGE sql AS $$
  SELECT '{"title":"AI post","slug":"ai-post","lang":"en","excerpt":"E","body":"<p>AI</p>"}'::jsonb || over $$;
CREATE FUNCTION pg_temp.page(over jsonb DEFAULT '{}') RETURNS jsonb LANGUAGE sql AS $$
  SELECT '{"title":"AI page","slug":"ai-page","lang":"en","seo_title":null,"seo_description":"D","blocks":{"v":2,"blocks":[]}}'::jsonb || over $$;
-- Saves as a key; the ids are remembered under a name.
CREATE TEMP TABLE t (which text PRIMARY KEY, id uuid);
CREATE FUNCTION pg_temp.save(p_key text, p_kind text, p_id uuid, p_draft jsonb, p_as text DEFAULT NULL, p_visible boolean DEFAULT true) RETURNS text LANGUAGE plpgsql AS $$
DECLARE r jsonb; v_hash text := pg_temp.h(p_key);
BEGIN
  SET LOCAL ROLE service_role;
  r := public.save_mcp_draft(v_hash, p_kind, p_id, p_draft, p_visible);
  RESET ROLE;
  IF p_as IS NOT NULL THEN INSERT INTO t VALUES (p_as, (r ->> 'id')::uuid); END IF;
  RETURN r ->> 'outcome';
END $$;
CREATE FUNCTION pg_temp.id(p_which text) RETURNS uuid LANGUAGE sql AS $$ SELECT id FROM t WHERE which = p_which $$;
CREATE FUNCTION pg_temp.post(p_which text) RETURNS text LANGUAGE sql AS $$
  SELECT format('%s|%s|%s|published=%s', title, slug, body, is_published) FROM public.blog_posts WHERE id = pg_temp.id(p_which) $$;
CREATE FUNCTION pg_temp.pg(p_which text) RETURNS text LANGUAGE sql AS $$
  SELECT format('%s|%s|%s', title, slug, status) FROM public.pages WHERE id = pg_temp.id(p_which) $$;
CREATE FUNCTION pg_temp.taken(p_which text) RETURNS text LANGUAGE sql AS $$
  SELECT (taken_over_at IS NOT NULL)::text FROM public.mcp_drafts WHERE coalesce(blog_post_id, page_id) = pg_temp.id(p_which) $$;

-- Create and change its own draft.
SELECT pg_temp.expect('new blog draft', pg_temp.save('one', 'blog', NULL, pg_temp.blog(), 'post'), 'created');
SELECT pg_temp.expect('it is a draft', pg_temp.post('post'), 'AI post|ai-post|<p>AI</p>|published=f');
SELECT pg_temp.expect('nothing that makes it public is set', (SELECT format('%s|%s|%s|%s|%s', published_at, scheduled_publish_at, scheduled_unpublish_at, show_on_homepage, author_id) FROM public.blog_posts WHERE id = pg_temp.id('post')), '|||f|');
SELECT pg_temp.expect('new page draft', pg_temp.save('one', 'page', NULL, pg_temp.page(), 'page'), 'created');
SELECT pg_temp.expect('it is a draft', pg_temp.pg('page'), 'AI page|ai-page|draft');
SELECT pg_temp.expect('visitors see neither: ' || q, pg_temp.as_user(NULL, q), 'n=0')
  FROM unnest(ARRAY[$$SELECT 1 FROM public.blog_posts WHERE slug = 'ai-post'$$, $$SELECT 1 FROM public.pages WHERE slug = 'ai-page'$$]) q;
SELECT pg_temp.expect('it changes its own blog draft', pg_temp.save('one', 'blog', pg_temp.id('post'), pg_temp.blog('{"title":"Two","body":"<p>2</p>"}')), 'updated');
SELECT pg_temp.expect('in place, same address', pg_temp.post('post'), 'Two|ai-post|<p>2</p>|published=f');
SELECT pg_temp.expect('its own change does not count as a person''s', pg_temp.taken('post'), 'false');
SELECT pg_temp.expect('so it can change it again', pg_temp.save('one', 'blog', pg_temp.id('post'), pg_temp.blog('{"title":"Three"}')), 'updated');
SELECT pg_temp.expect('it changes its own page draft', pg_temp.save('one', 'page', pg_temp.id('page'), pg_temp.page('{"title":"P2"}')), 'updated');
SELECT pg_temp.expect('in place', pg_temp.pg('page'), 'P2|ai-page|draft');
SELECT pg_temp.expect('and again', pg_temp.save('one', 'page', pg_temp.id('page'), pg_temp.page('{"title":"P3"}')), 'updated');

-- The key.
SELECT pg_temp.expect(k || ' (' || kind || ') is refused', pg_temp.save(k, kind, CASE kind WHEN 'blog' THEN pg_temp.id('post') ELSE pg_temp.id('page') END,
    CASE kind WHEN 'blog' THEN pg_temp.blog('{"title":"X"}') ELSE pg_temp.page('{"title":"X"}') END), want)
  FROM (VALUES ('reader', 'blog', 'not_allowed'), ('reader', 'page', 'not_allowed'), ('blogger', 'page', 'not_allowed'),
    ('expired', 'blog', 'invalid_key'), ('unknown', 'page', 'invalid_key')) v(k, kind, want);
UPDATE public.profiles SET is_admin = false WHERE id = :admin;
SELECT pg_temp.expect('a key dies with the admin role', pg_temp.save('one', 'blog', NULL, pg_temp.blog()), 'invalid_key');
UPDATE public.profiles SET is_admin = true WHERE id = :admin;
UPDATE public.design_mcp_keys SET blog_level = 'read' WHERE name = 'one';
SELECT pg_temp.expect('a lowered level applies at once, also to its own draft', pg_temp.save('one', 'blog', pg_temp.id('post'), pg_temp.blog()), 'not_allowed');
UPDATE public.design_mcp_keys SET blog_level = 'draft' WHERE name = 'one';
SELECT pg_temp.expect('nothing was changed', pg_temp.post('post') || pg_temp.pg('page'), 'Three|ai-post|<p>AI</p>|published=fP3|ai-page|draft');

-- Whatever is not its own untouched draft stays as it is, and the text becomes a new draft.
CREATE FUNCTION pg_temp.copies(p_what text, p_key text, p_kind text, p_which text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE before text; after text;
BEGIN
  EXECUTE format('SELECT to_jsonb(x)::text FROM public.%I x WHERE id = $1', CASE p_kind WHEN 'blog' THEN 'blog_posts' ELSE 'pages' END) INTO before USING pg_temp.id(p_which);
  PERFORM pg_temp.expect(p_what || ': a copy', pg_temp.save(p_key, p_kind, pg_temp.id(p_which),
    CASE p_kind WHEN 'blog' THEN pg_temp.blog('{"title":"Overwritten"}') ELSE pg_temp.page('{"title":"Overwritten"}') END, p_what), 'copied');
  EXECUTE format('SELECT to_jsonb(x)::text FROM public.%I x WHERE id = $1', CASE p_kind WHEN 'blog' THEN 'blog_posts' ELSE 'pages' END) INTO after USING pg_temp.id(p_which);
  PERFORM pg_temp.expect(p_what || ': the original is untouched', after, before);
  PERFORM pg_temp.expect(p_what || ': the copy is another row, a draft of this key',
    (SELECT (pg_temp.id(p_what) <> pg_temp.id(p_which) AND k.name = p_key AND d.taken_over_at IS NULL
       AND coalesce(NOT b.is_published, g.status = 'draft'))::text
       FROM public.mcp_drafts d JOIN public.design_mcp_keys k ON k.id = d.key_id
       LEFT JOIN public.blog_posts b ON b.id = d.blog_post_id LEFT JOIN public.pages g ON g.id = d.page_id
      WHERE coalesce(d.blog_post_id, d.page_id) = pg_temp.id(p_what)), 'true');
  UPDATE public.mcp_change_log SET created_at = now() - interval '2 hours'; -- the limit per hour has its own test
END $$;

INSERT INTO t SELECT 'person post', gen_random_uuid() UNION ALL SELECT 'person page', gen_random_uuid()
  UNION ALL SELECT 'live post', gen_random_uuid() UNION ALL SELECT 'live page', gen_random_uuid() UNION ALL SELECT 'system page', gen_random_uuid();
INSERT INTO public.blog_posts (id, title, slug, body, is_published, published_at) VALUES
  (pg_temp.id('person post'), 'Mine', 'mine', 'x', false, NULL), (pg_temp.id('live post'), 'Live', 'live', 'x', true, now());
INSERT INTO public.pages (id, title, slug, lang, status, system_key) VALUES
  (pg_temp.id('person page'), 'Mine', 'mine', 'en', 'draft', NULL), (pg_temp.id('live page'), 'Live', 'live', 'en', 'published', NULL);
INSERT INTO public.pages (id, title, slug, lang, status, system_key)
SELECT pg_temp.id('system page'), 'About', 'system-om', 'en', 'draft', 'om' WHERE NOT EXISTS (SELECT 1 FROM public.pages WHERE system_key = 'om' AND lang = 'en');
SELECT pg_temp.copies('a person''s post', 'one', 'blog', 'person post');
SELECT pg_temp.copies('a person''s page', 'one', 'page', 'person page');
SELECT pg_temp.copies('a published post', 'one', 'blog', 'live post');
SELECT pg_temp.copies('a published page', 'one', 'page', 'live page');
SELECT pg_temp.copies('a built-in page', 'one', 'page', 'system page');
SELECT pg_temp.copies('another key''s post', 'two', 'blog', 'post');
SELECT pg_temp.copies('another key''s page', 'two', 'page', 'page');

-- Taken over by a person, in every way that counts. One new draft per case.
CREATE FUNCTION pg_temp.touched(p_what text, p_kind text, p_sql text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE s text;
BEGIN
  PERFORM pg_temp.save('one', p_kind, NULL, CASE p_kind WHEN 'blog' THEN pg_temp.blog() ELSE pg_temp.page() END, 'draft: ' || p_what);
  FOREACH s IN ARRAY string_to_array(p_sql, ';') LOOP
    PERFORM pg_temp.expect(p_what || ': admin', pg_temp.as_user('a0000000-0000-4000-8000-000000000001', replace(s, '$id', quote_literal(pg_temp.id('draft: ' || p_what)))), 'n=1');
  END LOOP;
  PERFORM pg_temp.expect(p_what || ': marked', pg_temp.taken('draft: ' || p_what), 'true');
  PERFORM pg_temp.copies(p_what, 'one', p_kind, 'draft: ' || p_what);
END $$;
INSERT INTO public.blog_tags (id, name, slug) VALUES ('b0000000-0000-4000-8000-000000000001', 'mcp-t', 'mcp-t');
INSERT INTO public.campaigns (id, name, slug, title, starts_at, ends_at) VALUES ('c0000000-0000-4000-8000-000000000001', 'C', 'mcp-c', 'C', now(), now() + interval '1 day');
SELECT pg_temp.touched(what, kind, sql) FROM (VALUES
  ('edited post', 'blog', $$UPDATE public.blog_posts SET body = 'mine' WHERE id = $id$$),
  ('post saved without changes', 'blog', $$UPDATE public.blog_posts SET title = title WHERE id = $id$$),
  ('published post', 'blog', $$UPDATE public.blog_posts SET is_published = true, published_at = now() WHERE id = $id$$),
  ('post published once', 'blog', $$UPDATE public.blog_posts SET is_published = true, published_at = now() WHERE id = $id;UPDATE public.blog_posts SET is_published = false, published_at = NULL WHERE id = $id$$),
  ('scheduled post', 'blog', $$UPDATE public.blog_posts SET scheduled_publish_at = now() + interval '1 day' WHERE id = $id$$),
  ('tagged post', 'blog', $$INSERT INTO public.blog_post_tags (post_id, tag_id) VALUES ($id, 'b0000000-0000-4000-8000-000000000001')$$),
  ('post in a campaign', 'blog', $$INSERT INTO public.campaign_items (campaign_id, item_type, item_id) VALUES ('c0000000-0000-4000-8000-000000000001', 'blog_post', $id)$$),
  ('edited page', 'page', $$UPDATE public.pages SET title = 'mine' WHERE id = $id$$),
  ('published page', 'page', $$UPDATE public.pages SET status = 'published' WHERE id = $id$$),
  ('page published once', 'page', $$UPDATE public.pages SET status = 'published' WHERE id = $id;UPDATE public.pages SET status = 'draft', published_at = NULL WHERE id = $id$$)
) v(what, kind, sql);
-- The jobs that publish by themselves write as the owner of the database.
SELECT pg_temp.save('one', 'blog', NULL, pg_temp.blog(), 'job');
UPDATE public.blog_posts SET is_published = true WHERE id = pg_temp.id('job');
SELECT pg_temp.expect('published by a job: marked', pg_temp.taken('job'), 'true');
SELECT pg_temp.copies('published by a job', 'one', 'blog', 'job');

-- A removed key: its drafts stay, and no key may change them.
SELECT pg_temp.save('blogger', 'blog', NULL, pg_temp.blog(), 'orphan');
SELECT pg_temp.expect('admin removes the key', pg_temp.as_user(:admin, $$DELETE FROM public.design_mcp_keys WHERE name = 'blogger'$$), 'n=1');
SELECT pg_temp.expect('the removed key saves nothing', pg_temp.save('blogger', 'blog', pg_temp.id('orphan'), pg_temp.blog()), 'invalid_key');
SELECT pg_temp.copies('draft of a removed key', 'one', 'blog', 'orphan');

SELECT pg_temp.expect('the log still says which key it was', (SELECT string_agg(DISTINCT key_name || ' ' || action, ',') FROM public.mcp_change_log WHERE item_id = pg_temp.id('orphan')), 'blogger created');

-- Without "may read unpublished": hidden and missing are the same, but its own drafts can be changed.
SELECT pg_temp.expect('a person''s draft', pg_temp.save('blind', 'blog', pg_temp.id('person post'), pg_temp.blog()), 'not_found');
SELECT pg_temp.expect('a person''s page', pg_temp.save('blind', 'page', pg_temp.id('person page'), pg_temp.page()), 'not_found');
SELECT pg_temp.expect('an id that does not exist', pg_temp.save('blind', 'blog', gen_random_uuid(), pg_temp.blog()), 'not_found');
SELECT pg_temp.expect('a page id as a post', pg_temp.save('one', 'blog', pg_temp.id('page'), pg_temp.blog()), 'not_found');
SELECT pg_temp.expect('a published ' || kind || ' that visitors cannot see now', pg_temp.save('blind', kind, pg_temp.id(which), d, NULL, visible), 'not_found')
  FROM (VALUES ('blog', 'live post', pg_temp.blog()), ('page', 'live page', pg_temp.page())) v(kind, which, d), unnest(ARRAY[false, NULL]) visible;
SELECT pg_temp.expect('with the checkbox that does not matter', pg_temp.save('one', 'blog', pg_temp.id('live post'), pg_temp.blog(), NULL, false), 'copied');
SELECT pg_temp.copies('a public post', 'blind', 'blog', 'live post');
SELECT pg_temp.save('blind', 'blog', NULL, pg_temp.blog(), 'blind');
SELECT pg_temp.expect('its own draft', pg_temp.save('blind', 'blog', pg_temp.id('blind'), pg_temp.blog(), NULL, false), 'updated');
-- A number after the address would tell that a hidden row has it.
SELECT pg_temp.expect('the address is only in the answer to a key that may read unpublished content: ' || k,
    (SELECT string_agg(f, ',' ORDER BY f) FROM jsonb_object_keys(public.save_mcp_draft(pg_temp.h(k), 'blog', NULL, pg_temp.blog('{"slug":"mine"}'))) f), want)
  FROM (VALUES ('one', 'id,outcome,slug'), ('blind', 'id,outcome')) v(k, want);
UPDATE public.pages SET campaign_id = 'c0000000-0000-4000-8000-000000000001' WHERE id = pg_temp.id('person page');
SELECT pg_temp.expect('campaign pages are not part of the area', pg_temp.save('one', 'page', pg_temp.id('person page'), pg_temp.page()), 'not_found');

-- Any language code (20261229140000); which ones the site offers is checked by the edge function.
SELECT pg_temp.expect('a ' || kind || ' in Spanish', pg_temp.save('one', kind, NULL, CASE kind WHEN 'blog' THEN pg_temp.blog('{"lang":"es","slug":"hola"}') ELSE pg_temp.page('{"lang":"es","slug":"hola"}') END), 'created')
  FROM (VALUES ('blog'), ('page')) v(kind);
SELECT pg_temp.expect('saved as Spanish', (SELECT lang FROM public.blog_posts WHERE slug = 'hola') || (SELECT lang FROM public.pages WHERE slug = 'hola'), 'eses');

-- The content.
SELECT pg_temp.expect('refused: ' || over, pg_temp.save('one', kind, NULL, CASE kind WHEN 'blog' THEN pg_temp.blog(over::jsonb) ELSE pg_temp.page(over::jsonb) END), 'invalid')
  FROM (VALUES ('blog', '{"is_published":true}'), ('blog', '{"published_at":"2020-01-01"}'), ('blog', '{"scheduled_publish_at":"2020-01-01"}'), ('blog', '{"show_on_homepage":true}'),
    ('page', '{"status":"published"}'), ('page', '{"system_key":"start"}'), ('page', '{"campaign_id":null}'), ('blog', '{"blocks":{}}'),
    ('blog', '{"title":" "}'), ('blog', '{"title":null}'), ('blog', '{"body":""}'), ('blog', '{"lang":"spanish"}'), ('blog', '{"lang":"ES"}'), ('page', '{"lang":null}'), ('blog', '{"slug":"No"}'), ('blog', '{"slug":null}'),
    ('page', '{"slug":"system-start"}'), ('page', '{"slug":"kampanj-x"}'), ('page', '{"blocks":[]}'), ('page', '{"blocks":null}')) v(kind, over);
-- Films: only the forms that the edge function builds, on a post and in the blocks of a page.
CREATE TEMP TABLE film (address text, ok boolean);
INSERT INTO film VALUES
  ('https://www.youtube.com/watch?v=dQw4w9WgXcQ', true), ('https://vimeo.com/123456789', true), ('https://vimeo.com/123456789/0a1b2c3d4e', true),
  ('https://player.mediadelivery.net/embed/12345/6f1d2c3b-4a5e-4f60-8a7b-9c0d1e2f3a4b', true),
  ('http://www.youtube.com/watch?v=dQw4w9WgXcQ', false), ('https://youtu.be/dQw4w9WgXcQ', false), ('https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=x', false),
  ('https://wwwxyoutube.com/watch?v=dQw4w9WgXcQ', false), ('https://evil.test/https://vimeo.com/123456789', false), ('https://vimeo.com.evil.test/123456789', false),
  ('https://vimeo.com@evil.test/123456789', false), ('https://vimeo.com:8443/123456789', false), ('https://vimeo.com/123456789?h=0a1b2c3d4e', false),
  ('https://vimeo.com/123456789/settings', false), (E'https://vimeo.com/123456789\n', false), (E'x\nhttps://vimeo.com/123456789', false),
  ('https://player.mediadelivery.net/embed/12345/x?autoplay=true', false), ('https://example.com/film.mp4', false), ('javascript:alert(1)', false),
  ('<iframe src="https://vimeo.com/123456789"></iframe>', false), (' ', false);
UPDATE public.mcp_change_log SET created_at = now() - interval '2 hours';
SELECT pg_temp.expect('film on a post: ' || address, pg_temp.save('one', 'blog', NULL, pg_temp.blog(jsonb_build_object('video_url', address))), CASE WHEN ok THEN 'created' ELSE 'invalid' END) FROM film;
SELECT pg_temp.expect('film in a block (' || field || '): ' || address, pg_temp.save('two', 'page', NULL, pg_temp.page(jsonb_build_object('blocks',
    jsonb_build_object('v', 2, 'blocks', jsonb_build_array(jsonb_build_object('type', 'x', 'props', jsonb_build_object(field, address))))))), CASE WHEN ok THEN 'created' ELSE 'invalid' END)
  FROM film, unnest(ARRAY['url', 'videoUrl']) field;
SELECT pg_temp.expect('refused in the blocks: ' || b, pg_temp.save('one', 'page', NULL, pg_temp.page(jsonb_build_object('blocks', b::jsonb))), 'invalid')
  FROM unnest(ARRAY['{"v":2,"blocks":[{"children":[{"props":{"items":[{"url":"https://evil.test"}]}}]}]}', '{"v":2,"blocks":[{"props":{"url":null}}]}', '{"v":2,"blocks":[{"props":{"videoUrl":["https://evil.test"]}}]}',
    '{"v":2,"blocks":[{"props":{"url":"https://vimeo.com/123456789"}},{"props":{"url":"https://evil.test"}}]}']) b;
SELECT pg_temp.expect('an empty film field is no film', pg_temp.save('one', 'page', NULL, pg_temp.page('{"blocks":{"v":2,"blocks":[{"type":"video","props":{"url":""}}]}}')), 'created');
SELECT pg_temp.expect('refused on a post: ' || v, pg_temp.save('one', 'blog', NULL, pg_temp.blog(jsonb_build_object('video_url', v::jsonb))), 'invalid')
  FROM unnest(ARRAY['""', '5', 'true', '["https://vimeo.com/123456789"]', '{"a":1}']) v;
SELECT pg_temp.expect('a page has no film of its own', pg_temp.save('one', 'page', NULL, pg_temp.page('{"video_url":"https://vimeo.com/123456789"}')), 'invalid');
CREATE FUNCTION pg_temp.film_of(p_which text) RETURNS text LANGUAGE sql AS $$ SELECT format('%s|%s', coalesce(video_url, '-'), is_published) FROM public.blog_posts WHERE id = pg_temp.id(p_which) $$;
SELECT pg_temp.save('one', 'blog', NULL, pg_temp.blog('{"video_url":"https://vimeo.com/123456789/0a1b2c3d4e"}'), 'film');
SELECT pg_temp.expect('the film is saved, and the post is still a draft', pg_temp.film_of('film'), 'https://vimeo.com/123456789/0a1b2c3d4e|f');
SELECT pg_temp.expect('the film can be changed', pg_temp.save('one', 'blog', pg_temp.id('film'), pg_temp.blog('{"video_url":"https://vimeo.com/987654321"}')), 'updated');
SELECT pg_temp.expect('to the new one', pg_temp.film_of('film'), 'https://vimeo.com/987654321|f');
SELECT pg_temp.save('two', 'blog', pg_temp.id('film'), pg_temp.blog(), 'film copy');
SELECT pg_temp.expect('a copy does not tell or take over the film of the original', pg_temp.film_of('film copy') || pg_temp.film_of('film'), '-|fhttps://vimeo.com/987654321|f');
SELECT pg_temp.expect('a version without a film', pg_temp.save('one', 'blog', pg_temp.id('film'), pg_temp.blog()), 'updated');
SELECT pg_temp.expect('has none', pg_temp.film_of('film'), '-|f');
SELECT pg_temp.expect('a film does not open anyone else''s post', pg_temp.save('blind', 'blog', pg_temp.id('person post'), pg_temp.blog('{"video_url":"https://vimeo.com/123456789"}')), 'not_found');
UPDATE public.mcp_change_log SET created_at = now() - interval '2 hours';
SELECT pg_temp.expect('not an object', pg_temp.save('one', 'blog', NULL, '[]'), 'invalid');
SELECT pg_temp.expect('no content', pg_temp.save('one', 'blog', NULL, NULL), 'invalid');
SELECT pg_temp.expect('too large', pg_temp.save('one', 'blog', NULL, pg_temp.blog(jsonb_build_object('body', repeat('x', 500001)))), 'too_large');
SELECT pg_temp.save('one', 'blog', NULL, pg_temp.blog(jsonb_build_object('slug', repeat('a', 100))), 'long 1');
SELECT pg_temp.save('one', 'blog', NULL, pg_temp.blog(jsonb_build_object('slug', repeat('a', 100))), 'long 2');
SELECT pg_temp.expect('a taken address gets a number', (SELECT slug FROM public.blog_posts WHERE id = pg_temp.id('long 2')), repeat('a', 94) || '-2');

-- The limits.
SELECT pg_temp.expect('admin deletes a draft', pg_temp.as_user(:admin, format('DELETE FROM public.blog_posts WHERE id = %L', pg_temp.id('tagged post'))), 'n=1');
SELECT pg_temp.expect('and one with a tag', pg_temp.as_user(:admin, format('DELETE FROM public.blog_posts WHERE id = %L', pg_temp.id('draft: tagged post'))), 'n=1');
SELECT pg_temp.expect('the marks are gone with them', pg_temp.taken('tagged post'), NULL);
CREATE FUNCTION pg_temp.many(p_key text, p_n int, p_id uuid) RETURNS text LANGUAGE plpgsql AS $$
DECLARE r text; n int := 0;
BEGIN
  FOR i IN 1..p_n LOOP r := pg_temp.save(p_key, 'blog', p_id, pg_temp.blog()); IF r IN ('created', 'updated') THEN n := n + 1; END IF; END LOOP;
  RETURN n || ' ' || r;
END $$;
UPDATE public.mcp_change_log SET created_at = now() - interval '2 hours';
SELECT pg_temp.expect('60 saves an hour', pg_temp.many('one', 61, pg_temp.id('post')), '60 rate_limited');
SELECT pg_temp.expect('another key is not affected', pg_temp.save('two', 'blog', NULL, pg_temp.blog()), 'created');
UPDATE public.mcp_change_log SET created_at = now() - interval '2 hours';
SELECT pg_temp.expect('an hour later it opens', pg_temp.save('one', 'blog', pg_temp.id('post'), pg_temp.blog()), 'updated');
DELETE FROM public.mcp_drafts WHERE blog_post_id IS DISTINCT FROM pg_temp.id('post');
SELECT pg_temp.many('one', 50, NULL), pg_temp.many('two', 48, NULL);
UPDATE public.mcp_change_log SET created_at = now() - interval '2 hours';
SELECT pg_temp.expect('at most 100 drafts waiting', pg_temp.many('one', 5, NULL), '1 full');
SELECT pg_temp.expect('its own can still be changed', pg_temp.save('one', 'blog', pg_temp.id('post'), pg_temp.blog()), 'updated');

-- The log: what, which row and which key, nothing else.
SELECT pg_temp.expect('columns of the log', (SELECT string_agg(column_name, ',' ORDER BY ordinal_position) FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'mcp_change_log'), 'id,key_id,key_name,action,kind,item_id,created_at');
SELECT pg_temp.expect('each kind of change is there', (SELECT string_agg(DISTINCT action || ' ' || kind, ',' ORDER BY action || ' ' || kind) FROM public.mcp_change_log), 'copied blog,copied page,created blog,created page,updated blog,updated page');
SELECT pg_temp.expect('a refused save leaves no trace', (SELECT count(*)::text FROM public.mcp_change_log l JOIN public.design_mcp_keys k ON k.id = l.key_id WHERE k.name IN ('reader', 'expired')), '0');
UPDATE public.mcp_change_log SET created_at = now() - interval '13 months';
SELECT pg_temp.save('one', 'blog', pg_temp.id('post'), pg_temp.blog());
SELECT pg_temp.expect('entries older than a year are deleted', (SELECT count(*)::text FROM public.mcp_change_log), '1');

-- Who may do what.
SELECT pg_temp.expect('admin reads the drafts and the log', pg_temp.as_user(:admin, 'SELECT 1 FROM public.mcp_drafts LIMIT 1') || pg_temp.as_user(:admin, 'SELECT 1 FROM public.mcp_change_log'), 'n=1n=1');
SELECT pg_temp.expect(who || ' sees neither', pg_temp.as_user(uid::uuid, 'SELECT 1 FROM public.mcp_drafts') || pg_temp.as_user(uid::uuid, 'SELECT 1 FROM public.mcp_change_log'), 'n=0n=0')
  FROM (VALUES ('instructor', :instr), ('participant', :anna)) v(who, uid);
SELECT pg_temp.expect('anon: ' || q, pg_temp.as_user(NULL, q), 'error 42501')
  FROM unnest(ARRAY['SELECT 1 FROM public.mcp_drafts', 'SELECT 1 FROM public.mcp_change_log']) q;
-- Not even an admin: otherwise a person's post could be handed to a key.
SELECT pg_temp.expect(coalesce(uid, 'anon') || ': ' || q, pg_temp.as_user(uid::uuid, q), 'error 42501')
  FROM (VALUES (:admin), (:instr), (NULL)) v(uid), unnest(ARRAY[
    'UPDATE public.mcp_drafts SET taken_over_at = NULL', 'DELETE FROM public.mcp_drafts', 'INSERT INTO public.mcp_drafts (blog_post_id) VALUES (gen_random_uuid())',
    'DELETE FROM public.mcp_change_log', 'UPDATE public.mcp_change_log SET action = action', $$SELECT public.save_mcp_draft('x', 'blog', NULL, '{}')$$]) q;
SELECT pg_temp.expect('service_role only reads the marks', has_table_privilege('service_role', 'public.mcp_drafts', 'INSERT, UPDATE, DELETE')::text, 'false');
ROLLBACK;
