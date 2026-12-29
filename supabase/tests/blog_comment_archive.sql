-- SQL test for the archive of imported blog comments (migration 20261225170000). Local only:
--   docker exec -i supabase_db_<project_id> psql -U postgres -v ON_ERROR_STOP=1 -X < supabase/tests/blog_comment_archive.sql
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

DELETE FROM public.admin_settings WHERE key = 'blog_comment_archive';
INSERT INTO public.blog_posts (id, title, slug, body, is_published, scheduled_publish_at) VALUES
  ('b0000000-0000-4000-8000-000000000001', 'P', 'bca-published', '', true, NULL),
  ('b0000000-0000-4000-8000-000000000002', 'D', 'bca-draft', '', false, NULL),
  ('b0000000-0000-4000-8000-000000000003', 'S', 'bca-scheduled', '', false, now() - interval '1 minute');
SELECT pg_temp.expect('shown by default', (SELECT bool_and(show_comment_archive)::text FROM public.blog_posts WHERE slug LIKE 'bca-%'), 'true');

-- 1. Admin saves; a thread in one statement, the reply before its parent
SELECT pg_temp.expect('admin inserts', pg_temp.as_user(:admin, $q$WITH i AS (INSERT INTO blog_comment_archive (id, post_id, parent_id, posted_at, body, role, source_id) VALUES
  ('c0000000-0000-4000-8000-000000000002', 'b0000000-0000-4000-8000-000000000001', 'c0000000-0000-4000-8000-000000000001', now(), 'Reply', 'author', '2'),
  ('c0000000-0000-4000-8000-000000000001', 'b0000000-0000-4000-8000-000000000001', NULL, NULL, 'First', 'reader', '1'),
  ('c0000000-0000-4000-8000-000000000003', 'b0000000-0000-4000-8000-000000000002', NULL, now(), 'On a draft', 'reader', '1'),
  ('c0000000-0000-4000-8000-000000000004', 'b0000000-0000-4000-8000-000000000003', NULL, now(), 'On a scheduled post', 'reader', '1')
  RETURNING 1) SELECT count(*) FROM i$q$), '4');

-- 2. Reading: only the published post for others, everything for admin
\set seen '$q$SELECT string_agg(body, '','' ORDER BY body) FROM blog_comment_archive WHERE post_id::text LIKE ''b0000000-%''$q$'
SELECT pg_temp.expect('anon reads the published post only', pg_temp.as_user(NULL, :seen), 'First,Reply');
SELECT pg_temp.expect('a participant too', pg_temp.as_user(:anna, :seen), 'First,Reply');
SELECT pg_temp.expect('admin reads everything', pg_temp.as_user(:admin, :seen), 'First,On a draft,On a scheduled post,Reply');

-- 3. The switch per post
SELECT pg_temp.expect('admin hides one archive', pg_temp.as_user(:admin, $q$UPDATE blog_posts SET show_comment_archive = false WHERE slug = 'bca-published' RETURNING 'ok'$q$), 'ok');
SELECT pg_temp.expect('hidden from anon', pg_temp.as_user(NULL, :seen), NULL);
SELECT pg_temp.expect('hidden from a participant', pg_temp.as_user(:anna, :seen), NULL);
SELECT pg_temp.expect('admin still sees it', pg_temp.as_user(:admin, :seen), 'First,On a draft,On a scheduled post,Reply');
SELECT pg_temp.expect('a participant cannot turn it on', pg_temp.as_user(:anna, $q$WITH u AS (UPDATE blog_posts SET show_comment_archive = true WHERE slug = 'bca-published' RETURNING 1) SELECT count(*) FROM u$q$), '0');
UPDATE public.blog_posts SET show_comment_archive = true WHERE slug = 'bca-published';

-- 4. The switch for the site: only an explicit false turns it off (the same cases as the parser's test)
CREATE FUNCTION pg_temp.with_setting(p_value text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM public.admin_settings WHERE key = 'blog_comment_archive';
  IF p_value IS NOT NULL THEN INSERT INTO public.admin_settings (key, value) VALUES ('blog_comment_archive', p_value); END IF;
  RETURN pg_temp.as_user(NULL, 'SELECT count(*) FROM blog_comment_archive WHERE post_id = ''b0000000-0000-4000-8000-000000000001''');
END $$;
SELECT pg_temp.expect('setting ' || coalesce(v, 'missing'), pg_temp.with_setting(v), w) FROM (VALUES
  ('{"v":1,"enabled":false}', '0'), ('{"v":1,"enabled":true}', '2'), (NULL, '2'), ('', '2'), ('{broken', '2'), ('null', '2'),
  ('[]', '2'), ('false', '2'), ('{"v":2,"enabled":false}', '2'), ('{"enabled":false}', '2'), ('{"v":1}', '2'), ('{"v":1,"enabled":"false"}', '2')) t(v, w);
SELECT pg_temp.with_setting('{"v":1,"enabled":false}');
SELECT pg_temp.expect('admin reads with the site switch off', pg_temp.as_user(:admin, :seen), 'First,On a draft,On a scheduled post,Reply');
SELECT pg_temp.expect('a participant cannot change the site switch', pg_temp.as_user(:anna, $q$WITH u AS (UPDATE admin_settings SET value = '{"v":1,"enabled":true}' WHERE key = 'blog_comment_archive' RETURNING 1) SELECT count(*) FROM u$q$), '0');
SELECT pg_temp.with_setting(NULL);

-- 5. Nobody but admin writes, and nobody changes
\set ins '$q$INSERT INTO blog_comment_archive (post_id, body, source_id) VALUES (''b0000000-0000-4000-8000-000000000001'', ''x'', ''9'')$q$'
\set del '$q$WITH d AS (DELETE FROM blog_comment_archive WHERE source_id = ''1'' RETURNING 1) SELECT count(*) FROM d$q$'
\set upd '$q$UPDATE blog_comment_archive SET body = ''changed'' WHERE source_id = ''1''$q$'
SELECT pg_temp.expect('anon cannot insert', pg_temp.as_user(NULL, :ins), 'error 42501');
SELECT pg_temp.expect('a participant cannot insert', pg_temp.as_user(:anna, :ins), 'error 42501');
SELECT pg_temp.expect('anon cannot delete', pg_temp.as_user(NULL, :del), 'error 42501');
SELECT pg_temp.expect('a participant deletes nothing', pg_temp.as_user(:anna, :del), '0');
SELECT pg_temp.expect('anon cannot update', pg_temp.as_user(NULL, :upd), 'error 42501');
SELECT pg_temp.expect('a participant cannot update', pg_temp.as_user(:anna, :upd), 'error 42501');
SELECT pg_temp.expect('not even admin updates', pg_temp.as_user(:admin, :upd), 'error 42501');
SELECT pg_temp.expect('rights', (SELECT string_agg(grantee || ':' || privilege_type, ' ' ORDER BY grantee, privilege_type) FROM information_schema.role_table_grants
  WHERE table_schema = 'public' AND table_name = 'blog_comment_archive' AND grantee IN ('anon', 'authenticated', 'PUBLIC')),
  'anon:SELECT authenticated:DELETE authenticated:INSERT authenticated:SELECT');

-- 6. Duplicates and invalid rows
SELECT pg_temp.expect('the same source comment twice', pg_temp.as_user(:admin, $q$INSERT INTO blog_comment_archive (post_id, body, source_id) VALUES ('b0000000-0000-4000-8000-000000000001', 'x', '1')$q$), 'error 23505');
SELECT pg_temp.expect('a parent on another post', pg_temp.as_user(:admin, $q$INSERT INTO blog_comment_archive (post_id, parent_id, body, source_id) VALUES ('b0000000-0000-4000-8000-000000000001', 'c0000000-0000-4000-8000-000000000003', 'x', '8')$q$), 'error 23503');
SELECT pg_temp.expect('unknown role', pg_temp.as_user(:admin, $q$INSERT INTO blog_comment_archive (post_id, body, role, source_id) VALUES ('b0000000-0000-4000-8000-000000000001', 'x', 'admin', '8')$q$), 'error 23514');
SELECT pg_temp.expect('empty text', pg_temp.as_user(:admin, $q$INSERT INTO blog_comment_archive (post_id, body, source_id) VALUES ('b0000000-0000-4000-8000-000000000001', '', '8')$q$), 'error 23514');
SELECT pg_temp.expect('too long text', pg_temp.as_user(:admin, $q$INSERT INTO blog_comment_archive (post_id, body, source_id) VALUES ('b0000000-0000-4000-8000-000000000001', repeat('x', 10001), '8')$q$), 'error 23514');

-- 7. Deleting: one comment leaves its reply standing on its own, a post takes its archive along
SELECT pg_temp.expect('admin deletes one comment', pg_temp.as_user(:admin, $q$DELETE FROM blog_comment_archive WHERE id = 'c0000000-0000-4000-8000-000000000001' RETURNING 'ok'$q$), 'ok');
SELECT pg_temp.expect('the reply stays', (SELECT body || '|' || coalesce(parent_id::text, 'top') || '|' || (post_id IS NOT NULL) FROM blog_comment_archive WHERE id = 'c0000000-0000-4000-8000-000000000002'), 'Reply|top|true');
INSERT INTO blog_comment_archive (post_id, parent_id, body, source_id) VALUES ('b0000000-0000-4000-8000-000000000001', 'c0000000-0000-4000-8000-000000000002', 'Reply 2', '5');
SELECT pg_temp.expect('admin deletes the posts', pg_temp.as_user(:admin, $q$WITH d AS (DELETE FROM blog_posts WHERE slug LIKE 'bca-%' RETURNING 1) SELECT count(*) FROM d$q$), '3');
SELECT pg_temp.expect('the archive is gone', (SELECT count(*)::text FROM blog_comment_archive WHERE post_id::text LIKE 'b0000000-%'), '0');
ROLLBACK;
