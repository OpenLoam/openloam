-- SQL test for alt text on published block pages (migration 20261225160000). Local only:
--   docker exec -i supabase_db_<project_id> psql -U postgres -v ON_ERROR_STOP=1 -X < supabase/tests/pages_alt_text.sql
-- Everything is rolled back. Each check prints "OK ..." or raises.
BEGIN;
CREATE FUNCTION pg_temp.expect(p_what text, p_got text, p_want text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF p_got IS DISTINCT FROM p_want THEN RAISE EXCEPTION 'FAIL %: got %, want %', p_what, p_got, p_want; END IF;
  RAISE NOTICE 'OK %', p_what;
END $$;
INSERT INTO auth.users (id, email, instance_id, aud, role) VALUES
  ('a0000000-0000-4000-8000-000000000001', 'admin@test.invalid', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated');
INSERT INTO public.profiles (id, email) VALUES ('a0000000-0000-4000-8000-000000000001', 'admin@test.invalid') ON CONFLICT (id) DO NOTHING;
UPDATE public.profiles SET is_admin = true WHERE id = 'a0000000-0000-4000-8000-000000000001';

-- Runs SQL as an admin through the API's role: 'ok', the hint, or the error code
CREATE FUNCTION pg_temp.as_admin(p_sql text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE r text := 'ok'; h text;
BEGIN
  PERFORM set_config('request.jwt.claims', '{"sub":"a0000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
  SET LOCAL ROLE authenticated;
  BEGIN EXECUTE p_sql;
  EXCEPTION WHEN OTHERS THEN GET STACKED DIAGNOSTICS h = PG_EXCEPTION_HINT; r := coalesce(nullif(h, ''), SQLSTATE); END;
  RESET ROLE; PERFORM set_config('request.jwt.claims', '', true); RETURN r;
END $$;
CREATE FUNCTION pg_temp.save(p_doc jsonb, p_status text DEFAULT 'published') RETURNS text LANGUAGE sql AS $$
  SELECT pg_temp.as_admin(format('INSERT INTO public.pages (slug, lang, title, status, blocks) VALUES (%L, ''en'', ''T'', %L, %L)',
    'alt-' || replace(gen_random_uuid()::text, '-', ''), p_status, p_doc)) $$;
CREATE FUNCTION pg_temp.doc(p_type text, p_props jsonb) RETURNS jsonb LANGUAGE sql AS $$
  SELECT jsonb_build_object('v', 2, 'blocks', jsonb_build_array(jsonb_build_object('id', 'b1', 'type', p_type, 'props', p_props))) $$;
CREATE FUNCTION pg_temp.nested(p_type text, p_props jsonb) RETURNS jsonb LANGUAGE sql AS $$
  SELECT jsonb_build_object('v', 2, 'blocks', jsonb_build_array(jsonb_build_object('id', 'c1', 'type', 'columns', 'props', '{}'::jsonb,
    'children', pg_temp.doc('text', '{"html":"x"}') -> 'blocks' || (pg_temp.doc(p_type, p_props) -> 'blocks')))) $$;

-- ── Every block with images: refused without alt text, at both levels; allowed as a draft and with alt text ──
CREATE TEMP TABLE bad(name text, type text, props jsonb) ON COMMIT DROP;
INSERT INTO bad VALUES
  ('image and text', 'imageText', '{"image":"https://x.se/a.jpg","alt":""}'),
  ('banner', 'imageBanner', '{"image":"https://x.se/a.jpg","alt":""}'),
  ('gallery', 'gallery', '{"images":[{"image":"https://x.se/a.jpg","alt":""}]}'),
  ('quote with a photo', 'quotes', '{"source":"own","layout":"photo","items":[{"text":"Q","image":"https://x.se/a.jpg","alt":""}]}');
SELECT pg_temp.expect(name || ': refused', pg_temp.save(pg_temp.doc(type, props)), 'image_alt_missing'),
       pg_temp.expect(name || ': refused in a layout block', pg_temp.save(pg_temp.nested(type, props)), 'image_alt_missing'),
       pg_temp.expect(name || ': refused when alt is missing', pg_temp.save(pg_temp.doc(type, replace(props::text, '"alt": ""', '"x": ""')::jsonb)), 'image_alt_missing'),
       pg_temp.expect(name || ': refused when alt is only whitespace', pg_temp.save(pg_temp.doc(type, replace(props::text, '"alt": ""', '"alt": " \n\u00a0"')::jsonb)), 'image_alt_missing'),
       pg_temp.expect(name || ': refused when alt is not a text', pg_temp.save(pg_temp.doc(type, replace(props::text, '"alt": ""', '"alt": 5')::jsonb)), 'image_alt_missing'),
       pg_temp.expect(name || ': a draft is allowed', pg_temp.save(pg_temp.doc(type, props), 'draft'), 'ok'),
       pg_temp.expect(name || ': allowed with alt text', pg_temp.save(pg_temp.doc(type, replace(props::text, '"alt": ""', '"alt": "A boat"')::jsonb)), 'ok'),
       pg_temp.expect(name || ': allowed with alt text in a layout block', pg_temp.save(pg_temp.nested(type, replace(props::text, '"alt": ""', '"alt": "A boat"')::jsonb)), 'ok'),
       pg_temp.expect(name || ': allowed without an image', pg_temp.save(pg_temp.doc(type, replace(props::text, 'https://x.se/a.jpg', ' \n')::jsonb)), 'ok')
  FROM bad;

-- ── Lists ──
SELECT pg_temp.expect('gallery: one of several images lacks alt text', pg_temp.save(pg_temp.doc('gallery',
  '{"images":[{"image":"https://x.se/a.jpg","alt":"A"},{"image":"https://x.se/b.jpg","alt":""},{"image":"https://x.se/c.jpg","alt":"C"}]}')), 'image_alt_missing');
SELECT pg_temp.expect('gallery: all have alt text, and an empty item is ignored', pg_temp.save(pg_temp.doc('gallery',
  '{"images":[{"image":"https://x.se/a.jpg","alt":"A"},{"image":"","alt":""},{"image":"https://x.se/c.jpg","alt":"C"}]}')), 'ok');
SELECT pg_temp.expect('gallery: the second block on the page is checked too', pg_temp.save(
  jsonb_build_object('v', 2, 'blocks', (pg_temp.doc('text', '{}') -> 'blocks') || (pg_temp.doc('gallery', '{"images":[{"image":"https://x.se/a.jpg"}]}') -> 'blocks'))), 'image_alt_missing');

-- ── Quotes: only the photo that is shown, as in the editor ──
SELECT pg_temp.expect('quotes: ' || what, pg_temp.save(pg_temp.doc('quotes', props::jsonb)), want) FROM (VALUES
  ('no source means own quotes', '{"layout":"photo","items":[{"text":"Q","image":"https://x.se/a.jpg"}]}', 'image_alt_missing'),
  ('a photo hidden by the layout single is allowed', '{"source":"own","layout":"single","items":[{"text":"Q","image":"https://x.se/a.jpg"}]}', 'ok'),
  ('a photo hidden by the layout cards is allowed', '{"source":"own","layout":"cards","items":[{"text":"Q","image":"https://x.se/a.jpg"}]}', 'ok'),
  ('no layout is the standard one, without a photo', '{"source":"own","items":[{"text":"Q","image":"https://x.se/a.jpg"}]}', 'ok'),
  ('reviews never show a photo', '{"source":"reviews","layout":"photo","items":[{"text":"Q","image":"https://x.se/a.jpg"}]}', 'ok'),
  ('only the first quote is shown', '{"source":"own","layout":"photo","items":[{"text":"Q","image":"https://x.se/a.jpg","alt":"A"},{"text":"R","image":"https://x.se/b.jpg"}]}', 'ok'),
  ('a quote without text is skipped: allowed', '{"source":"own","layout":"photo","items":[{"text":" ","image":"https://x.se/a.jpg"},{"text":"R","image":"https://x.se/b.jpg","alt":"B"}]}', 'ok'),
  ('a quote without text is skipped: refused', '{"source":"own","layout":"photo","items":[{"text":"","image":"https://x.se/a.jpg","alt":"A"},{"text":"R","image":"https://x.se/b.jpg"}]}', 'image_alt_missing')
) v(what, props, want);

-- ── Other blocks and strange shapes ──
SELECT pg_temp.expect('other blocks: ' || type, pg_temp.save(pg_temp.doc(type, props::jsonb)), 'ok') FROM (VALUES
  ('hero', '{"background":"image","image":"https://x.se/a.jpg"}'),
  ('text', '{"html":"<img src=\"https://x.se/a.jpg\">"}'),
  ('unknownType', '{"image":"https://x.se/a.jpg","images":[{"image":"https://x.se/a.jpg"}]}')
) v(type, props);
SELECT pg_temp.expect('strange shape is no crash: ' || blocks, pg_temp.save(jsonb_build_object('v', 2, 'blocks', blocks::jsonb)), 'ok') FROM (VALUES
  ('[]'), ('[null, 5, "x", [], {}]'), ('[{"type":"imageBanner"}]'), ('[{"type":"imageBanner","props":"x"}]'), ('[{"type":"imageBanner","props":{"image":5}}]'),
  ('[{"type":"gallery","props":{"images":{"image":"x"}}}]'), ('[{"type":"gallery","props":{"images":[null, 5, "x", []]}}]'),
  ('[{"type":"quotes","props":{"layout":"photo","items":"x"}}]'), ('[{"type":"quotes","props":{"layout":"photo","items":[null, {"text":5,"image":"x"}]}}]'),
  ('[{"type":"columns","children":{"type":"gallery"}}]'), ('[{"type":["gallery"],"props":[]}]')
) v(blocks);
SELECT pg_temp.expect('blocks that are not a list are refused by the table''s own check', pg_temp.save('{"v":2,"blocks":{}}'), '23514');

-- ── A page that was published before the rule: nothing changes until it is saved again ──
ALTER TABLE public.pages DISABLE TRIGGER pages_enforce_publishable;
INSERT INTO public.pages (id, slug, lang, title, status, blocks) VALUES
  ('e0000000-0000-4000-8000-000000000001', 'alt-old', 'en', 'Old', 'published', pg_temp.doc('imageBanner', '{"image":"https://x.se/a.jpg","alt":""}'));
ALTER TABLE public.pages ENABLE TRIGGER pages_enforce_publishable;
SELECT pg_temp.expect('old page: still published', (SELECT status FROM public.pages WHERE slug = 'alt-old'), 'published');
SELECT pg_temp.expect('old page: saved again as published it needs alt text', pg_temp.as_admin($q$UPDATE public.pages SET title = 'New' WHERE slug = 'alt-old'$q$), 'image_alt_missing');
SELECT pg_temp.expect('old page: can be unpublished', pg_temp.as_admin($q$UPDATE public.pages SET status = 'draft' WHERE slug = 'alt-old'$q$), 'ok');
SELECT pg_temp.expect('old page: publishing the draft again is refused', pg_temp.as_admin($q$UPDATE public.pages SET status = 'published' WHERE slug = 'alt-old'$q$), 'image_alt_missing');
SELECT pg_temp.expect('old page: published with alt text', pg_temp.as_admin($q$UPDATE public.pages SET status = 'published',
  blocks = jsonb_set(blocks, '{blocks,0,props,alt}', '"A boat"') WHERE slug = 'alt-old'$q$), 'ok');
SELECT pg_temp.expect('publishing sets published_at', (SELECT (published_at IS NOT NULL)::text FROM public.pages WHERE slug = 'alt-old'), 'true');

SELECT pg_temp.expect('the function is not callable by ' || r, has_function_privilege(r, 'public.pages_enforce_publishable()', 'EXECUTE')::text, 'false')
  FROM unnest(ARRAY['anon', 'authenticated']) r;
ROLLBACK;
