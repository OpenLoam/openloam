-- SQL test for content in more languages (migration 20261223250000). Local only:
--   docker exec -i supabase_db_<project_id> psql -U postgres -v ON_ERROR_STOP=1 -X < supabase/tests/content_translations.sql
-- Everything is rolled back. Each check prints "OK ..." or raises.
BEGIN;
CREATE FUNCTION pg_temp.expect(p_what text, p_got text, p_want text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF p_got IS DISTINCT FROM p_want THEN RAISE EXCEPTION 'FAIL %: got %, want %', p_what, p_got, p_want; END IF;
  RAISE NOTICE 'OK %', p_what;
END $$;
-- Runs p_sql as a user (NULL = anon) and gives the first value or the error code.
CREATE FUNCTION pg_temp.as_user(p_uid uuid, p_sql text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE r text;
BEGIN
  IF p_uid IS NULL THEN PERFORM set_config('request.jwt.claims', '{"role":"anon"}', true); SET LOCAL ROLE anon;
  ELSE PERFORM set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true); SET LOCAL ROLE authenticated; END IF;
  BEGIN EXECUTE p_sql INTO r;
  EXCEPTION WHEN OTHERS THEN r := 'error ' || SQLSTATE; END;
  RESET ROLE; PERFORM set_config('request.jwt.claims', '', true); RETURN r;
END $$;

INSERT INTO auth.users (id, email, instance_id, aud, role)
SELECT ('a0000000-0000-4000-8000-00000000000' || n)::uuid, u || '@test.invalid', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated'
  FROM (VALUES (1,'admin'),(2,'anna')) v(n, u);
INSERT INTO public.profiles (id, email) SELECT id, email FROM auth.users WHERE email LIKE '%@test.invalid' ON CONFLICT (id) DO NOTHING;
UPDATE public.profiles SET is_admin = true WHERE email = 'admin@test.invalid';
\set admin '''a0000000-0000-4000-8000-000000000001'''
\set anna '''a0000000-0000-4000-8000-000000000002'''

-- 1. Shape
SELECT pg_temp.expect('shape ' || j, public.is_translations(j::jsonb)::text, w) FROM (VALUES
  ('{}', 'true'), ('{"de":{"title":"T"}}', 'true'), ('{"de":{},"fi":{"body":""}}', 'true'),
  ('[]', 'false'), ('null', 'false'), ('"x"', 'false'), ('{"de":"T"}', 'false'), ('{"de":{"title":1}}', 'false'),
  ('{"de":{"title":null}}', 'false'), ('{"DE":{}}', 'false'), ('{"sv":{"title":"T"}}', 'false'), ('{"en":{"title":"T"}}', 'false')) v(j, w);

-- 2. upsert_campaign: admin only, saves, and leaves the texts alone without the parameter
SELECT pg_temp.expect('a participant cannot save a campaign',
  pg_temp.as_user(:anna, $q$SELECT upsert_campaign(p_name => 'X', p_slug => 'tr-x', p_title => 'X', p_starts_at => now(), p_ends_at => now() + interval '1 day')$q$), 'error 42501');
SELECT pg_temp.expect('anon cannot save a campaign',
  pg_temp.as_user(NULL, $q$SELECT upsert_campaign(p_name => 'X', p_slug => 'tr-x', p_title => 'X', p_starts_at => now(), p_ends_at => now() + interval '1 day')$q$), 'error 42501');
SELECT set_config('t.id', pg_temp.as_user(:admin, $q$SELECT upsert_campaign(p_name => 'C', p_slug => 'tr-c', p_title => 'Titel', p_title_en => 'Title', p_status => 'active',
  p_starts_at => now(), p_ends_at => now() + interval '1 day', p_translations => '{"de":{"title":"Titel DE"}}')$q$), true);
SELECT pg_temp.expect('new campaign', (SELECT concat_ws('|', title, title_en, translations #>> '{de,title}') FROM campaigns WHERE id = current_setting('t.id')::uuid), 'Titel|Title|Titel DE');
SELECT pg_temp.as_user(:admin, format('SELECT upsert_campaign(p_id => %L, p_title => %L)', current_setting('t.id'), 'Ny'));
SELECT pg_temp.expect('an update without translations keeps them', (SELECT title || '|' || (translations #>> '{de,title}') FROM campaigns WHERE id = current_setting('t.id')::uuid), 'Ny|Titel DE');
SELECT pg_temp.as_user(:admin, format('SELECT upsert_campaign(p_id => %L, p_translations => %L)', current_setting('t.id'), '{}'));
SELECT pg_temp.expect('they can be emptied', (SELECT translations::text FROM campaigns WHERE id = current_setting('t.id')::uuid), '{}');
SELECT pg_temp.expect('a broken value is refused',
  pg_temp.as_user(:admin, format('SELECT upsert_campaign(p_id => %L, p_translations => %L)', current_setting('t.id'), '{"de":"x"}')), 'error 23514');

-- 3. Column privileges on campaigns
UPDATE campaigns SET status = 'active' WHERE id = current_setting('t.id')::uuid; -- an update without p_status makes it a draft
SELECT pg_temp.expect('anon reads translations', pg_temp.as_user(NULL, $q$SELECT translations::text FROM campaigns WHERE slug = 'tr-c'$q$), '{}');
SELECT pg_temp.expect('freebie_file_url is still hidden', pg_temp.as_user(NULL, $q$SELECT freebie_file_url FROM campaigns WHERE slug = 'tr-c'$q$), 'error 42501');

-- 4. Offers and emails
SELECT pg_temp.as_user(:admin, format('SELECT sync_campaign_items(%L, %L)', current_setting('t.id'),
  '[{"item_type":"course","item_id":"c0000000-0000-4000-8000-000000000001","custom_label":"A","translations":{"de":{"custom_label":"DE"}}},{"item_type":"service","item_id":"c0000000-0000-4000-8000-000000000002"}]'));
SELECT pg_temp.expect('offers', (SELECT string_agg(translations::text, ' ' ORDER BY item_type) FROM campaign_items WHERE campaign_id = current_setting('t.id')::uuid), '{"de": {"custom_label": "DE"}} {}');
SELECT pg_temp.as_user(:admin, format('SELECT sync_campaign_emails(%L, %L)', current_setting('t.id'),
  '[{"subject":"S","html_body":"H","send_at":"2099-01-01T00:00:00Z","translations":{"de":{"subject":"DE"}}}]'));
SELECT pg_temp.expect('a new email', (SELECT translations #>> '{de,subject}' FROM campaign_emails WHERE campaign_id = current_setting('t.id')::uuid), 'DE');
SELECT pg_temp.as_user(:admin, format('SELECT sync_campaign_emails(%L, %L)', current_setting('t.id'),
  json_build_array(json_build_object('id', (SELECT id FROM campaign_emails WHERE campaign_id = current_setting('t.id')::uuid), 'subject', 'S2', 'html_body', 'H', 'send_at', '2099-01-01T00:00:00Z'))::text));
SELECT pg_temp.expect('an update without the field keeps it', (SELECT subject || '|' || (translations #>> '{de,subject}') FROM campaign_emails WHERE campaign_id = current_setting('t.id')::uuid), 'S2|DE');
SELECT pg_temp.expect('a participant cannot sync emails', pg_temp.as_user(:anna, format('SELECT sync_campaign_emails(%L, %L)', current_setting('t.id'), '[]')), 'error P0001');

-- 5. An admin writes the other tables directly (the CHECK function must be callable)
SELECT pg_temp.expect('service', pg_temp.as_user(:admin, $q$INSERT INTO services (title, slug, translations) VALUES ('T', 'tr-s', '{"de":{"title":"D"}}') RETURNING translations #>> '{de,title}'$q$), 'D');
SELECT pg_temp.expect('tag', pg_temp.as_user(:admin, $q$INSERT INTO blog_tags (name, slug, translations) VALUES ('T-tr', 'tr-t', '{"de":{"name":"D"}}') RETURNING translations #>> '{de,name}'$q$), 'D');
-- One function only: two signatures would make the call ambiguous.
SELECT pg_temp.expect('one upsert_campaign', (SELECT count(*)::text FROM pg_proc WHERE proname = 'upsert_campaign'), '1');
ROLLBACK;
