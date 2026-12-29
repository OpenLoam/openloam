-- SQL test for the media library's folders (migration 20261218110000).
-- Run locally against `supabase start` (never against production):
--   docker exec -i supabase_db_<project_id> psql -U postgres -v ON_ERROR_STOP=1 -X < supabase/tests/media_foldrar.sql
-- Everything runs in a transaction that is rolled back. Every check prints "OK ..." (NOTICE) or raises an error.
-- Roles as in PostgREST: SET LOCAL ROLE authenticated + JWT claims with sub.
-- People: admin (1), instructor A (2), instructor B (3), participant (4), instructor C with a withdrawn role (5).

BEGIN;

INSERT INTO auth.users (id, email, instance_id, aud, role)
VALUES
  ('a0000000-0000-4000-8000-000000000001', 'admin@test.invalid',  '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated'),
  ('a0000000-0000-4000-8000-000000000002', 'instra@test.invalid', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated'),
  ('a0000000-0000-4000-8000-000000000003', 'instrb@test.invalid', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated'),
  ('a0000000-0000-4000-8000-000000000004', 'delt@test.invalid',   '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated'),
  ('a0000000-0000-4000-8000-000000000005', 'instrc@test.invalid', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated');
INSERT INTO public.profiles (id, email)
SELECT id, email FROM auth.users WHERE email LIKE '%@test.invalid' ON CONFLICT (id) DO NOTHING;
UPDATE public.profiles SET is_admin = true WHERE id = 'a0000000-0000-4000-8000-000000000001';
UPDATE public.profiles SET is_instructor = true
  WHERE id IN ('a0000000-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000003', 'a0000000-0000-4000-8000-000000000005');

-- Files that already exist (as postgres): the root, B's folder and C's folder; A's older root file is owned by A.
INSERT INTO storage.objects (bucket_id, name, owner_id, metadata) VALUES
  ('media', 'rot.png', NULL, '{"mimetype":"image/png"}'),
  ('media', 'gammal-a.png', 'a0000000-0000-4000-8000-000000000002', '{"mimetype":"image/png"}'),
  ('media', 'instructors/a0000000-0000-4000-8000-000000000003/b.png', 'a0000000-0000-4000-8000-000000000003', '{"mimetype":"image/png"}'),
  ('media', 'instructors/a0000000-0000-4000-8000-000000000005/c.png', 'a0000000-0000-4000-8000-000000000005', '{"mimetype":"image/png"}');

CREATE FUNCTION pg_temp.as_user(p_uid uuid, p_sql text) RETURNS text
LANGUAGE plpgsql AS $$
DECLARE n int;
BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
  -- Storage refuses a direct DELETE on storage.objects unless this flag is set (RLS still applies)
  PERFORM set_config('storage.allow_delete_query', 'true', true);
  SET LOCAL ROLE authenticated;
  BEGIN
    EXECUTE p_sql;
    GET DIAGNOSTICS n = ROW_COUNT;
    RESET ROLE;
    RETURN 'n=' || n;
  EXCEPTION WHEN OTHERS THEN
    RESET ROLE;
    RETURN 'fel ' || SQLSTATE;
  END;
END $$;
GRANT ALL ON FUNCTION pg_temp.as_user(uuid, text) TO PUBLIC;

CREATE FUNCTION pg_temp.expect(p_label text, p_actual text, p_expected text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  IF p_actual IS DISTINCT FROM p_expected THEN
    RAISE EXCEPTION 'FAIL %: got %, expected %', p_label, p_actual, p_expected;
  END IF;
  RAISE NOTICE 'OK %', p_label;
END $$;

-- ── Instructor A ─────────────────────────────────────────────────────────────
SELECT pg_temp.expect('A lists the own folder (nothing there yet)',
  pg_temp.as_user('a0000000-0000-4000-8000-000000000002',
    $$SELECT 1 FROM storage.objects WHERE bucket_id='media' AND name LIKE 'instructors/a0000000-0000-4000-8000-000000000002/%'$$), 'n=0');
SELECT pg_temp.expect('A uploads to the own folder',
  pg_temp.as_user('a0000000-0000-4000-8000-000000000002',
    $$INSERT INTO storage.objects (bucket_id, name, owner_id, metadata) VALUES ('media','instructors/a0000000-0000-4000-8000-000000000002/a.png','a0000000-0000-4000-8000-000000000002','{"mimetype":"image/png"}')$$), 'n=1');
SELECT pg_temp.expect('A uploads to a subfolder',
  pg_temp.as_user('a0000000-0000-4000-8000-000000000002',
    $$INSERT INTO storage.objects (bucket_id, name, owner_id, metadata) VALUES ('media','instructors/a0000000-0000-4000-8000-000000000002/kurs1/a2.pdf','a0000000-0000-4000-8000-000000000002','{"mimetype":"application/pdf"}')$$), 'n=1');
SELECT pg_temp.expect('A creates a placeholder (text/plain)',
  pg_temp.as_user('a0000000-0000-4000-8000-000000000002',
    $$INSERT INTO storage.objects (bucket_id, name, owner_id, metadata) VALUES ('media','instructors/a0000000-0000-4000-8000-000000000002/ny/.emptyFolderPlaceholder','a0000000-0000-4000-8000-000000000002','{"mimetype":"text/plain"}')$$), 'n=1');
SELECT pg_temp.expect('A may not create a placeholder with another mimetype',
  pg_temp.as_user('a0000000-0000-4000-8000-000000000002',
    $$INSERT INTO storage.objects (bucket_id, name, owner_id, metadata) VALUES ('media','instructors/a0000000-0000-4000-8000-000000000002/x/.emptyFolderPlaceholder','a0000000-0000-4000-8000-000000000002','{"mimetype":"text/html"}')$$), 'fel 42501');
SELECT pg_temp.expect('A lists the own folder (3 objects)',
  pg_temp.as_user('a0000000-0000-4000-8000-000000000002',
    $$SELECT 1 FROM storage.objects WHERE bucket_id='media'$$), 'n=3');
SELECT pg_temp.expect('A is refused svg in the own folder',
  pg_temp.as_user('a0000000-0000-4000-8000-000000000002',
    $$INSERT INTO storage.objects (bucket_id, name, owner_id, metadata) VALUES ('media','instructors/a0000000-0000-4000-8000-000000000002/x.svg','a0000000-0000-4000-8000-000000000002','{"mimetype":"image/svg+xml"}')$$), 'fel 42501');
SELECT pg_temp.expect('A is refused png with text/html',
  pg_temp.as_user('a0000000-0000-4000-8000-000000000002',
    $$INSERT INTO storage.objects (bucket_id, name, owner_id, metadata) VALUES ('media','instructors/a0000000-0000-4000-8000-000000000002/x.png','a0000000-0000-4000-8000-000000000002','{"mimetype":"text/html"}')$$), 'fel 42501');
SELECT pg_temp.expect('A is refused in the root',
  pg_temp.as_user('a0000000-0000-4000-8000-000000000002',
    $$INSERT INTO storage.objects (bucket_id, name, owner_id, metadata) VALUES ('media','ny-rot.png','a0000000-0000-4000-8000-000000000002','{"mimetype":"image/png"}')$$), 'fel 42501');
SELECT pg_temp.expect('A is refused in the folder of B',
  pg_temp.as_user('a0000000-0000-4000-8000-000000000002',
    $$INSERT INTO storage.objects (bucket_id, name, owner_id, metadata) VALUES ('media','instructors/a0000000-0000-4000-8000-000000000003/x.png','a0000000-0000-4000-8000-000000000002','{"mimetype":"image/png"}')$$), 'fel 42501');
SELECT pg_temp.expect('A is refused directly in instructors/',
  pg_temp.as_user('a0000000-0000-4000-8000-000000000002',
    $$INSERT INTO storage.objects (bucket_id, name, owner_id, metadata) VALUES ('media','instructors/x.png','a0000000-0000-4000-8000-000000000002','{"mimetype":"image/png"}')$$), 'fel 42501');
SELECT pg_temp.expect('A is refused a path with ..',
  pg_temp.as_user('a0000000-0000-4000-8000-000000000002',
    $$INSERT INTO storage.objects (bucket_id, name, owner_id, metadata) VALUES ('media','instructors/a0000000-0000-4000-8000-000000000002/../x.png','a0000000-0000-4000-8000-000000000002','{"mimetype":"image/png"}')$$), 'fel 42501');
SELECT pg_temp.expect('A is refused in another bucket',
  pg_temp.as_user('a0000000-0000-4000-8000-000000000002',
    $$INSERT INTO storage.objects (bucket_id, name, owner_id, metadata) VALUES ('annan','instructors/a0000000-0000-4000-8000-000000000002/x.png','a0000000-0000-4000-8000-000000000002','{"mimetype":"image/png"}')$$), 'fel 42501');
SELECT pg_temp.expect('A deletes the file of B (0 rows)',
  pg_temp.as_user('a0000000-0000-4000-8000-000000000002',
    $$DELETE FROM storage.objects WHERE bucket_id='media' AND name = 'instructors/a0000000-0000-4000-8000-000000000003/b.png'$$), 'n=0');
SELECT pg_temp.expect('A deletes the root (0 rows)',
  pg_temp.as_user('a0000000-0000-4000-8000-000000000002',
    $$DELETE FROM storage.objects WHERE bucket_id='media' AND name = 'rot.png'$$), 'n=0');
SELECT pg_temp.expect('A does not move a file out of the own folder (UPDATE)',
  pg_temp.as_user('a0000000-0000-4000-8000-000000000002',
    $$UPDATE storage.objects SET name = 'flyttad.png' WHERE bucket_id='media' AND name = 'instructors/a0000000-0000-4000-8000-000000000002/a.png'$$), 'fel 42501');
-- Note: DELETE with WHERE also needs SELECT on the row, and instructors have no SELECT in the root. The
-- older policy "Utbildare kan radera egna filer" therefore gives nothing for files in the root (it was so
-- before the folders too, since listing has always been admin-only). Admin cleans up the root.
SELECT pg_temp.expect('A cannot delete an older file in the root (no SELECT there)',
  pg_temp.as_user('a0000000-0000-4000-8000-000000000002',
    $$DELETE FROM storage.objects WHERE bucket_id='media' AND name = 'gammal-a.png'$$), 'n=0');
SELECT pg_temp.expect('A deletes in the own folder (incl. subfolder)',
  pg_temp.as_user('a0000000-0000-4000-8000-000000000002',
    $$DELETE FROM storage.objects WHERE bucket_id='media' AND name LIKE 'instructors/a0000000-0000-4000-8000-000000000002/%'$$), 'n=3');

-- ── More UPDATE cases and path variants (A against B's file and the root) ─────
SELECT pg_temp.expect('A does not change the file of B (UPDATE)',
  pg_temp.as_user('a0000000-0000-4000-8000-000000000002',
    $$UPDATE storage.objects SET metadata = '{"mimetype":"image/png","x":1}' WHERE bucket_id='media' AND name = 'instructors/a0000000-0000-4000-8000-000000000003/b.png'$$), 'n=0');
SELECT pg_temp.expect('A does not move the file of B into the own folder (UPDATE)',
  pg_temp.as_user('a0000000-0000-4000-8000-000000000002',
    $$UPDATE storage.objects SET name = 'instructors/a0000000-0000-4000-8000-000000000002/stulen.png' WHERE bucket_id='media' AND name = 'instructors/a0000000-0000-4000-8000-000000000003/b.png'$$), 'n=0');
SELECT pg_temp.expect('A does not move the root file into the own folder (UPDATE)',
  pg_temp.as_user('a0000000-0000-4000-8000-000000000002',
    $$UPDATE storage.objects SET name = 'instructors/a0000000-0000-4000-8000-000000000002/rot.png' WHERE bucket_id='media' AND name = 'rot.png'$$), 'n=0');
SELECT pg_temp.expect('A is refused Instructors/<uid>/ (capital letter)',
  pg_temp.as_user('a0000000-0000-4000-8000-000000000002',
    $$INSERT INTO storage.objects (bucket_id, name, owner_id, metadata) VALUES ('media','Instructors/a0000000-0000-4000-8000-000000000002/x.png','a0000000-0000-4000-8000-000000000002','{"mimetype":"image/png"}')$$), 'fel 42501');
SELECT pg_temp.expect('A is refused a uuid with capital letters',
  pg_temp.as_user('a0000000-0000-4000-8000-000000000002',
    $$INSERT INTO storage.objects (bucket_id, name, owner_id, metadata) VALUES ('media','instructors/A0000000-0000-4000-8000-000000000002/x.png','a0000000-0000-4000-8000-000000000002','{"mimetype":"image/png"}')$$), 'fel 42501');
SELECT pg_temp.expect('A is refused instructors//<uid>/',
  pg_temp.as_user('a0000000-0000-4000-8000-000000000002',
    $$INSERT INTO storage.objects (bucket_id, name, owner_id, metadata) VALUES ('media','instructors//a0000000-0000-4000-8000-000000000002/x.png','a0000000-0000-4000-8000-000000000002','{"mimetype":"image/png"}')$$), 'fel 42501');

-- ── Instructor B does not see A's folder, only the own one ───────────────────
SELECT pg_temp.expect('B lists only the own folder',
  pg_temp.as_user('a0000000-0000-4000-8000-000000000003', $$SELECT 1 FROM storage.objects WHERE bucket_id='media'$$), 'n=1');

-- ── Withdrawn role (C) ───────────────────────────────────────────────────────
SELECT set_config('request.jwt.claims', '', true);
UPDATE public.profiles SET is_instructor = false WHERE id = 'a0000000-0000-4000-8000-000000000005';
SELECT pg_temp.expect('C (withdrawn role) lists nothing',
  pg_temp.as_user('a0000000-0000-4000-8000-000000000005', $$SELECT 1 FROM storage.objects WHERE bucket_id='media'$$), 'n=0');
SELECT pg_temp.expect('C (withdrawn role) is refused uploads to the old folder',
  pg_temp.as_user('a0000000-0000-4000-8000-000000000005',
    $$INSERT INTO storage.objects (bucket_id, name, owner_id, metadata) VALUES ('media','instructors/a0000000-0000-4000-8000-000000000005/ny.png','a0000000-0000-4000-8000-000000000005','{"mimetype":"image/png"}')$$), 'fel 42501');
SELECT pg_temp.expect('C (withdrawn role) deletes nothing',
  pg_temp.as_user('a0000000-0000-4000-8000-000000000005',
    $$DELETE FROM storage.objects WHERE bucket_id='media' AND name = 'instructors/a0000000-0000-4000-8000-000000000005/c.png'$$), 'n=0');

-- ── Participant ──────────────────────────────────────────────────────────────
SELECT pg_temp.expect('The participant lists nothing',
  pg_temp.as_user('a0000000-0000-4000-8000-000000000004', $$SELECT 1 FROM storage.objects WHERE bucket_id='media'$$), 'n=0');
SELECT pg_temp.expect('The participant is refused uploads to an instructor folder',
  pg_temp.as_user('a0000000-0000-4000-8000-000000000004',
    $$INSERT INTO storage.objects (bucket_id, name, owner_id, metadata) VALUES ('media','instructors/a0000000-0000-4000-8000-000000000004/x.png','a0000000-0000-4000-8000-000000000004','{"mimetype":"image/png"}')$$), 'fel 42501');

-- ── Admin sees everything────────────────────────────────────────────────────
SELECT pg_temp.expect('The admin lists everything (root, gammal-a, the folders of B and C)',
  pg_temp.as_user('a0000000-0000-4000-8000-000000000001', $$SELECT 1 FROM storage.objects WHERE bucket_id='media'$$), 'n=4');
SELECT pg_temp.expect('The admin deletes in an instructor folder',
  pg_temp.as_user('a0000000-0000-4000-8000-000000000001',
    $$DELETE FROM storage.objects WHERE bucket_id='media' AND name = 'instructors/a0000000-0000-4000-8000-000000000003/b.png'$$), 'n=1');

ROLLBACK;
