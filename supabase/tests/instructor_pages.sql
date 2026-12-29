-- SQL test for the instructor pages (migrations 20261227150000 and 20261229130000). Local only:
--   npm run test:db -- --container supabase_db_<project_id> instructor_pages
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
  FROM (VALUES (1,'admin'),(2,'ina'),(3,'otto'),(4,'pia')) v(n, u);
INSERT INTO public.profiles (id, email) SELECT id, email FROM auth.users WHERE email LIKE '%@test.invalid' ON CONFLICT (id) DO NOTHING;
UPDATE public.profiles SET is_admin = true WHERE email = 'admin@test.invalid';
UPDATE public.profiles SET is_instructor = true WHERE email IN ('ina@test.invalid', 'otto@test.invalid');
\set admin '''a0000000-0000-4000-8000-000000000001'''
\set ina '''a0000000-0000-4000-8000-000000000002'''
\set otto '''a0000000-0000-4000-8000-000000000003'''
\set pia '''a0000000-0000-4000-8000-000000000004'''

INSERT INTO public.courses (id, title, slug, language, is_published, listed) VALUES
  ('c0000000-0000-4000-8000-000000000001', 'Listed', 'ip-listed', 'en', true, true),
  ('c0000000-0000-4000-8000-000000000002', 'Unlisted', 'ip-unlisted', 'en', true, false),
  ('c0000000-0000-4000-8000-000000000003', 'Draft', 'ip-draft', 'en', false, true),
  ('c0000000-0000-4000-8000-000000000004', 'Someone else''s', 'ip-other', 'en', true, true);
INSERT INTO public.course_instructors (course_id, user_id) VALUES
  ('c0000000-0000-4000-8000-000000000001', :ina), ('c0000000-0000-4000-8000-000000000002', :ina),
  ('c0000000-0000-4000-8000-000000000003', :ina), ('c0000000-0000-4000-8000-000000000001', :otto),
  ('c0000000-0000-4000-8000-000000000004', :otto);

\set list '$q$SELECT coalesce(string_agg(slug, '','' ORDER BY slug), ''none'') FROM get_instructor_pages()$q$'
\set page '$q$SELECT coalesce((SELECT array_to_string(course_ids, '','') FROM get_instructor_page(''ina'')), ''none'')$q$'
\set names '$q$SELECT coalesce((SELECT string_agg(display_name, '','') FROM get_course_instructor_pages(''c0000000-0000-4000-8000-000000000001'')), ''none'')$q$'

-- 1. Who can create a page, and for whom
SELECT pg_temp.expect('an instructor creates their page', pg_temp.as_user(:ina, $q$INSERT INTO instructor_pages (user_id, slug, display_name, bio)
  VALUES ('a0000000-0000-4000-8000-000000000002', 'ina', 'Ina', 'Hello') RETURNING is_public::text$q$), 'false');
SELECT pg_temp.expect('not for someone else', pg_temp.as_user(:ina, $q$INSERT INTO instructor_pages (user_id, slug, display_name)
  VALUES ('a0000000-0000-4000-8000-000000000003', 'otto', 'Otto') RETURNING 1$q$), 'error 42501');
SELECT pg_temp.expect('a participant cannot', pg_temp.as_user(:pia, $q$INSERT INTO instructor_pages (user_id, slug, display_name)
  VALUES ('a0000000-0000-4000-8000-000000000004', 'pia', 'Pia') RETURNING 1$q$), 'error 42501');
SELECT pg_temp.expect('an admin without the role cannot', pg_temp.as_user(:admin, $q$INSERT INTO instructor_pages (user_id, slug, display_name)
  VALUES ('a0000000-0000-4000-8000-000000000001', 'admin', 'Admin') RETURNING 1$q$), 'error 42501');
SELECT pg_temp.expect('an admin cannot create one for an instructor', pg_temp.as_user(:admin, $q$INSERT INTO instructor_pages (user_id, slug, display_name, is_public)
  VALUES ('a0000000-0000-4000-8000-000000000003', 'otto', 'Otto', true) RETURNING 1$q$), 'error 42501');
SELECT pg_temp.expect('anon cannot', pg_temp.as_user(NULL, $q$INSERT INTO instructor_pages (user_id, slug, display_name)
  VALUES ('a0000000-0000-4000-8000-000000000003', 'otto', 'Otto') RETURNING 1$q$), 'error 42501');

-- 2. Off: nothing is visible, and a page that is off answers like one that does not exist
SELECT pg_temp.expect('off: not in the list', pg_temp.as_user(NULL, :list), 'none');
SELECT pg_temp.expect('off: no page', pg_temp.as_user(NULL, :page), 'none');
SELECT pg_temp.expect('off: no name on the course', pg_temp.as_user(NULL, :names), 'none');
SELECT pg_temp.expect('off: not for another instructor either', pg_temp.as_user(:otto, :page), 'none');

-- 3. The table itself: own row only, admin all, anon nothing
SELECT pg_temp.expect('the instructor reads their own', pg_temp.as_user(:ina, 'SELECT count(*) FROM instructor_pages'), '1');
SELECT pg_temp.expect('another instructor does not', pg_temp.as_user(:otto, 'SELECT count(*) FROM instructor_pages'), '0');
SELECT pg_temp.expect('a participant does not', pg_temp.as_user(:pia, 'SELECT count(*) FROM instructor_pages'), '0');
SELECT pg_temp.expect('admin does', pg_temp.as_user(:admin, 'SELECT count(*) FROM instructor_pages'), '1');
SELECT pg_temp.expect('anon has no right to the table', pg_temp.as_user(NULL, 'SELECT count(*) FROM instructor_pages'), 'error 42501');

-- 4. Only the instructor turns it on
\set turn_on '$q$WITH u AS (UPDATE instructor_pages SET is_public = true WHERE slug = ''ina'' RETURNING 1) SELECT count(*) FROM u$q$'
SELECT pg_temp.expect('admin cannot turn it on', pg_temp.as_user(:admin, :turn_on), '0');
SELECT pg_temp.expect('another instructor cannot', pg_temp.as_user(:otto, :turn_on), '0');
SELECT pg_temp.expect('anon cannot', pg_temp.as_user(NULL, :turn_on), 'error 42501');
SELECT pg_temp.expect('the instructor can', pg_temp.as_user(:ina, :turn_on), '1');

-- 5. On: the public fields, and only published and listed courses
SELECT pg_temp.expect('on: in the list', pg_temp.as_user(NULL, :list), 'ina');
SELECT pg_temp.expect('on: only the published and listed course', pg_temp.as_user(NULL, :page), 'c0000000-0000-4000-8000-000000000001');
SELECT pg_temp.expect('on: the name on the course, not the colleague whose page is off', pg_temp.as_user(NULL, :names), 'Ina');
SELECT pg_temp.expect('on: also on an unlisted course, which is reached by its link',
  pg_temp.as_user(NULL, $q$SELECT string_agg(slug, ',') FROM get_course_instructor_pages('c0000000-0000-4000-8000-000000000002')$q$), 'ina');
SELECT pg_temp.expect('on: not on a draft course',
  pg_temp.as_user(NULL, $q$SELECT count(*) FROM get_course_instructor_pages('c0000000-0000-4000-8000-000000000003')$q$), '0');
SELECT pg_temp.expect('on: the other languages are visible, on the page and in the list', (SELECT pg_temp.as_user(:ina,
  $q$UPDATE instructor_pages SET bio_translations = '{"sv": "Hej"}' WHERE slug = 'ina' RETURNING 'saved '$q$)
  || pg_temp.as_user(NULL, $q$SELECT bio_translations ->> 'sv' FROM get_instructor_page('ina')$q$)
  || pg_temp.as_user(NULL, $q$SELECT bio_translations ->> 'sv' FROM get_instructor_pages()$q$)), 'saved HejHej');
SELECT pg_temp.expect('another instructor cannot change them', pg_temp.as_user(:otto,
  $q$WITH u AS (UPDATE instructor_pages SET bio_translations = '{}' RETURNING 1) SELECT count(*) FROM u$q$), '0');
SELECT pg_temp.expect('nor an admin', pg_temp.as_user(:admin,
  $q$WITH u AS (UPDATE instructor_pages SET bio_translations = '{}' RETURNING 1) SELECT count(*) FROM u$q$), '0');
SELECT pg_temp.expect('nor anon', pg_temp.as_user(NULL, $q$UPDATE instructor_pages SET bio_translations = '{}' RETURNING 1$q$), 'error 42501');
SELECT pg_temp.expect('no user id or email among the fields', (
  SELECT count(*)::text FROM information_schema.parameters
   WHERE specific_schema = 'public' AND parameter_mode = 'OUT' AND parameter_name IN ('user_id', 'id', 'email', 'name')
     AND specific_name ~ '^get_(instructor_page|instructor_pages|course_instructor_pages)_[0-9]+$'), '0');
SELECT pg_temp.expect('the links to courses stay private', pg_temp.as_user(NULL, 'SELECT count(*) FROM course_instructors'), 'error 42501');

-- 6. What cannot be changed
SELECT pg_temp.expect('not the owner', pg_temp.as_user(:ina, $q$UPDATE instructor_pages SET user_id = 'a0000000-0000-4000-8000-000000000003' RETURNING 1$q$), 'error 42501');
SELECT pg_temp.expect('not the dates', pg_temp.as_user(:ina, $q$UPDATE instructor_pages SET created_at = now() RETURNING 1$q$), 'error 42501');

-- 7. Values
CREATE FUNCTION pg_temp.try_set(p_column text, p_value text) RETURNS text LANGUAGE sql AS $$
  SELECT pg_temp.as_user('a0000000-0000-4000-8000-000000000002',
    format('UPDATE public.instructor_pages SET %I = %s WHERE slug = ''ina'' RETURNING ''ok''', p_column, p_value))
$$;
SELECT pg_temp.expect(format('%s = %s', c, left(v, 90)), pg_temp.try_set(c, v), w) FROM (VALUES
  ('website_url', '''https://example.com''', 'ok'),
  ('website_url', '''http://example.com:8080/a?b=c#d''', 'ok'),
  ('website_url', '''javascript:alert(1)''', 'error 23514'),
  ('website_url', '''data:text/html,x''', 'error 23514'),
  ('website_url', '''//example.com''', 'error 23514'),
  ('website_url', '''https://user@example.com''', 'error 23514'),
  ('website_url', '''https://example.com\@evil.example''', 'error 23514'),
  ('website_url', '''https://example.com/"onclick=''', 'error 23514'),
  ('website_url', 'E''https://example.com/\nx''', 'error 23514'),
  ('website_url', 'E''x\nhttps://example.com''', 'error 23514'),
  ('website_url', '''https://example.com/'' || repeat(''a'', 300)', 'error 23514'),
  ('website_url', 'NULL', 'ok'),
  ('social_links', 'ARRAY[''https://social.example/@ina'', ''https://example.com/ina'']', 'ok'),
  ('social_links', 'ARRAY[''https://example.com'', ''javascript:alert(1)'']', 'error 23514'),
  ('social_links', 'ARRAY[''https://example.com'', NULL]', 'error 23514'),
  ('social_links', 'array_fill(''https://example.com''::text, ARRAY[6])', 'error 23514'),
  ('social_links', '''{}''', 'ok'),
  ('photo_path', '''instructors/a0000000-0000-4000-8000-000000000002/profile/photo-17.jpg''', 'ok'),
  ('photo_path', '''instructors/a0000000-0000-4000-8000-000000000003/profile/photo-1.jpg''', 'error 23514'),
  ('photo_path', '''instructors/a0000000-0000-4000-8000-000000000002/other/photo-1.jpg''', 'error 23514'),
  ('photo_path', '''instructors/a0000000-0000-4000-8000-000000000002/profile/../photo-1.jpg''', 'error 23514'),
  ('photo_path', '''instructors/a0000000-0000-4000-8000-000000000002/profile/photo-1.svg''', 'error 23514'),
  ('photo_path', '''instructors/a0000000-0000-4000-8000-000000000002/profile/other.jpg''', 'error 23514'),
  ('photo_path', '''https://evil.example/1.jpg''', 'error 23514'),
  ('photo_path', 'NULL', 'ok'),
  ('display_name', ''' ''', 'error 23514'),
  ('display_name', 'repeat(''a'', 101)', 'error 23514'),
  ('bio', 'repeat(''a'', 2001)', 'error 23514'),
  ('language', '''Swedish''', 'error 23514'),
  ('language', '''sv''', 'error 23514'), -- there is already another text in Swedish
  ('bio_translations', '''{"sv": "Hej", "de": "Hallo", "pt-BR": "Oi"}''', 'ok'),
  ('bio_translations', '''{"en": "Hello again"}''', 'error 23514'), -- the language of `bio`
  ('bio_translations', '''{"Swedish": "Hej"}''', 'error 23514'),
  ('bio_translations', '''{"sv": " "}''', 'error 23514'),
  ('bio_translations', '''{"sv": {"bio": "Hej"}}''', 'error 23514'),
  ('bio_translations', '''{"sv": null}''', 'error 23514'),
  ('bio_translations', '''["Hej"]''', 'error 23514'),
  ('bio_translations', '''"Hej"''', 'error 23514'),
  ('bio_translations', 'NULL', 'error 23502'),
  ('bio_translations', 'jsonb_build_object(''sv'', repeat(''å'', 2000))', 'ok'),
  ('bio_translations', 'jsonb_build_object(''sv'', repeat(''å'', 2001))', 'error 23514'),
  ('bio_translations', '(SELECT jsonb_object_agg(''a'' || chr(97 + n / 26) || chr(97 + n % 26), ''x'') FROM generate_series(0, 30) n)', 'error 23514'),
  ('bio_translations', '''{}''', 'ok'),
  ('language', '''sv''', 'ok'),
  ('slug', '''Ina''', 'error 23514'),
  ('slug', '''a/b''', 'error 23514'),
  ('slug', '''-ina''', 'error 23514'),
  ('slug', '''''', 'error 23514')) t(c, v, w);
SELECT pg_temp.expect('an address can only be taken once', pg_temp.as_user(:otto, $q$INSERT INTO instructor_pages (user_id, slug, display_name)
  VALUES ('a0000000-0000-4000-8000-000000000003', 'ina', 'Otto') RETURNING 1$q$), 'error 23505');

-- 8. An admin can take a page down, nobody else
SELECT pg_temp.expect('an instructor cannot hide a page', pg_temp.as_user(:otto, format('SELECT hide_instructor_page(%L)', :ina)), 'error 42501');
SELECT pg_temp.expect('nor anon', pg_temp.as_user(NULL, format('SELECT hide_instructor_page(%L)', :ina)), 'error 42501');
SELECT pg_temp.expect('still on', pg_temp.as_user(NULL, :list), 'ina');
SELECT pg_temp.as_user(:admin, format('SELECT hide_instructor_page(%L)', :ina));
SELECT pg_temp.expect('admin takes it down', pg_temp.as_user(NULL, :list), 'none');
SELECT pg_temp.expect('the text is kept', pg_temp.as_user(:ina, 'SELECT bio FROM instructor_pages'), 'Hello');
SELECT pg_temp.expect('admin cannot delete it', pg_temp.as_user(:admin, 'WITH d AS (DELETE FROM instructor_pages RETURNING 1) SELECT count(*) FROM d'), '0');
SELECT pg_temp.expect('the instructor turns it on again', pg_temp.as_user(:ina, :turn_on), '1');

-- 9. A revoked role hides the page at once, everywhere, and turns it off: it is not shown again without a new choice
SELECT pg_temp.as_user(:admin, format('SELECT set_instructor(%L, false)', :ina));
SELECT pg_temp.expect('revoked: not in the list', pg_temp.as_user(NULL, :list), 'none');
SELECT pg_temp.expect('revoked: no page', pg_temp.as_user(NULL, :page), 'none');
SELECT pg_temp.expect('revoked: no name on the course', pg_temp.as_user(NULL, :names), 'none');
SELECT pg_temp.expect('revoked: the page is off', (SELECT is_public::text FROM public.instructor_pages WHERE user_id = :ina), 'false');
SELECT pg_temp.expect('revoked: cannot turn it on', pg_temp.as_user(:ina, :turn_on), '0');
SELECT pg_temp.expect('revoked: cannot change the text', pg_temp.as_user(:ina, $q$WITH u AS (UPDATE instructor_pages SET bio = 'x' RETURNING 1) SELECT count(*) FROM u$q$), '0');
SELECT pg_temp.as_user(:admin, format('SELECT set_instructor(%L, true)', :ina));
SELECT pg_temp.expect('restored with set_instructor: still off', pg_temp.as_user(NULL, :list), 'none');
SELECT pg_temp.expect('restored: the instructor turns it on', pg_temp.as_user(:ina, :turn_on), '1');
UPDATE public.profiles SET is_admin = true WHERE id = :ina;
UPDATE public.profiles SET is_instructor = false WHERE id = :ina;
SELECT pg_temp.expect('revoked for an admin: cannot turn it on', pg_temp.as_user(:ina, :turn_on), '0');
UPDATE public.profiles SET is_instructor = true WHERE id = :ina;
SELECT pg_temp.expect('restored with a direct update, also for an admin: still off', pg_temp.as_user(NULL, :list), 'none');
UPDATE public.profiles SET is_admin = false WHERE id = :ina;
UPDATE public.profiles SET is_instructor = false WHERE id = :ina;
UPDATE public.instructor_pages SET is_public = true WHERE user_id = :ina; -- as if turned on while the role was being revoked
UPDATE public.profiles SET is_instructor = true WHERE id = :ina;
SELECT pg_temp.expect('restored: off also after a race with the revocation', pg_temp.as_user(NULL, :list), 'none');
SELECT pg_temp.expect('turned on again', pg_temp.as_user(:ina, :turn_on), '1');
UPDATE public.profiles SET name = 'New name' WHERE id = :ina;
SELECT pg_temp.expect('other changes to the profile leave the page alone', pg_temp.as_user(NULL, :list), 'ina');

-- 10. Deleting, also without the role: one's own page and its photo, nothing else
SELECT pg_temp.expect('another instructor cannot delete it', pg_temp.as_user(:otto, 'WITH d AS (DELETE FROM instructor_pages RETURNING 1) SELECT count(*) FROM d'), '0');
INSERT INTO storage.objects (bucket_id, name) VALUES
  ('media', 'instructors/a0000000-0000-4000-8000-000000000002/profile/photo-1.jpg'),
  ('media', 'instructors/a0000000-0000-4000-8000-000000000002/profile/course.jpg'),
  ('media', 'instructors/a0000000-0000-4000-8000-000000000002/photo-1.jpg'),
  ('media', 'instructors/a0000000-0000-4000-8000-000000000003/profile/photo-1.jpg'),
  ('media', 'photo-1.jpg');
UPDATE public.profiles SET is_instructor = false WHERE id = :ina;
\set files '$q$SELECT coalesce(string_agg(name, '','' ORDER BY name), ''none'') FROM storage.objects WHERE bucket_id = ''media''$q$'
SELECT pg_temp.expect('without the role: reads their own page', pg_temp.as_user(:ina, 'SELECT bio FROM instructor_pages'), 'Hello');
SELECT pg_temp.expect('without the role: sees only the page photo', pg_temp.as_user(:ina, :files), 'instructors/a0000000-0000-4000-8000-000000000002/profile/photo-1.jpg');
SELECT pg_temp.expect('a participant sees no files', pg_temp.as_user(:pia, :files), 'none');
-- The storage service deletes the row as the user, with this setting; the policies decide which rows.
SELECT set_config('storage.allow_delete_query', 'true', true);
SELECT pg_temp.expect('a participant deletes nothing', pg_temp.as_user(:pia, $q$WITH d AS (DELETE FROM storage.objects RETURNING 1) SELECT count(*) FROM d$q$), '0');
SELECT pg_temp.expect('without the role: deletes only the page photo', pg_temp.as_user(:ina, $q$WITH d AS (DELETE FROM storage.objects RETURNING 1) SELECT count(*) FROM d$q$), '1');
SELECT pg_temp.expect('without the role: cannot upload a new one', pg_temp.as_user(:ina, $q$INSERT INTO storage.objects (bucket_id, name, metadata)
  VALUES ('media', 'instructors/a0000000-0000-4000-8000-000000000002/profile/photo-2.jpg', '{"mimetype":"image/jpeg"}') RETURNING 1$q$), 'error 42501');
SELECT pg_temp.expect('without the role: cannot create a page', pg_temp.as_user(:pia, $q$INSERT INTO instructor_pages (user_id, slug, display_name)
  VALUES ('a0000000-0000-4000-8000-000000000004', 'pia', 'Pia') RETURNING 1$q$), 'error 42501');
SELECT pg_temp.expect('without the role: deletes their own page', pg_temp.as_user(:ina, 'WITH d AS (DELETE FROM instructor_pages RETURNING 1) SELECT count(*) FROM d'), '1');
UPDATE public.profiles SET is_instructor = true WHERE id = :ina;
INSERT INTO public.instructor_pages (user_id, slug, display_name, is_public) VALUES (:ina, 'ina', 'Ina', true);
SELECT pg_temp.expect('admin deletes the account', pg_temp.as_user(:admin, format('SELECT coalesce(delete_user(%L)::text, '''')', :ina)), '');
SELECT pg_temp.expect('the page is gone with the account', (SELECT count(*)::text FROM public.instructor_pages), '0');
ROLLBACK;
