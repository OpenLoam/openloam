-- SQL test for the language of blog tags (migration 20261225180000). Local only:
--   docker exec -i supabase_db_<project_id> psql -U postgres -v ON_ERROR_STOP=1 -X < supabase/tests/blog_tag_language.sql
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

-- 1. Admin writes; without a language the tag belongs to all
SELECT pg_temp.expect('a tag without a language belongs to all',
  pg_temp.as_user(:admin, $q$INSERT INTO blog_tags (name, slug) VALUES ('Tl-all', 'tl-all') RETURNING coalesce(lang, 'all')$q$), 'all');
SELECT pg_temp.expect('language ' || code, pg_temp.as_user(:admin, format('INSERT INTO blog_tags (name, slug, lang) VALUES (%L, %L, %L) RETURNING lang', 'Tl-' || code, 'tl-' || code, code)), code)
  FROM (VALUES ('sv'), ('en'), ('de'), ('pt-BR')) v(code);
SELECT pg_temp.expect('a language can be removed again',
  pg_temp.as_user(:admin, $q$UPDATE blog_tags SET lang = NULL WHERE slug = 'tl-de' RETURNING coalesce(lang, 'all')$q$), 'all');

-- 2. Format
SELECT pg_temp.expect('refused: "' || code || '"', pg_temp.as_user(:admin, format('UPDATE blog_tags SET lang = %L WHERE slug = %L RETURNING lang', code, 'tl-all')), 'error 23514')
  FROM (VALUES (''), ('SV'), ('swe'), ('sv-se'), ('sv;x'), (E'sv\n')) v(code);

-- 3. Everyone reads, only admin writes
SELECT pg_temp.expect('anon reads the language', pg_temp.as_user(NULL, $q$SELECT lang FROM blog_tags WHERE slug = 'tl-sv'$q$), 'sv');
SELECT pg_temp.expect('a participant reads the language', pg_temp.as_user(:anna, $q$SELECT lang FROM blog_tags WHERE slug = 'tl-sv'$q$), 'sv');
SELECT pg_temp.expect(who || ' cannot create a tag', pg_temp.as_user(uid, $q$INSERT INTO blog_tags (name, slug, lang) VALUES ('Tl-x', 'tl-x', 'sv') RETURNING lang$q$), 'error 42501')
  FROM (VALUES ('anon', NULL::uuid), ('a participant', :anna::uuid)) v(who, uid);
-- RLS hides the row from the UPDATE: no error, but nothing is changed.
SELECT pg_temp.expect(who || ' cannot change the language', pg_temp.as_user(uid, $q$UPDATE blog_tags SET lang = 'en' WHERE slug = 'tl-sv' RETURNING lang$q$), NULL)
  FROM (VALUES ('anon', NULL::uuid), ('a participant', :anna::uuid)) v(who, uid);
SELECT pg_temp.expect('the language is unchanged', (SELECT lang FROM blog_tags WHERE slug = 'tl-sv'), 'sv');
ROLLBACK;
