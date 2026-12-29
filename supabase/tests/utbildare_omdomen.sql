-- SQL test for the instructor's read access to reviews (migration 20261128110000).
-- Runs locally against `supabase start` (never against production):
--   docker exec -i supabase_db_<project_id> psql -U postgres -v ON_ERROR_STOP=1 -X < supabase/tests/utbildare_omdomen.sql
-- Everything happens in a transaction that is rolled back. as_user() gives 'n=<row count>' or
-- 'fel <SQLSTATE>: <text>'. RLS that hides rows gives n=0 (no error).
--
-- People: admin, instructor A (course A), instructor B (course B), participant.
-- Reviews in course A: draft, pending, approved, hidden. One pending in course B, one in a service.

BEGIN;

INSERT INTO auth.users (id, email, instance_id, aud, role)
VALUES
  ('a0000000-0000-4000-8000-000000000001', 'admin@test.invalid',     '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated'),
  ('a0000000-0000-4000-8000-000000000002', 'instra@test.invalid',    '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated'),
  ('a0000000-0000-4000-8000-000000000003', 'instrb@test.invalid',    '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated'),
  ('a0000000-0000-4000-8000-000000000004', 'deltagare@test.invalid', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated');

INSERT INTO public.profiles (id, email)
SELECT id, email FROM auth.users WHERE email LIKE '%@test.invalid'
ON CONFLICT (id) DO NOTHING;

UPDATE public.profiles SET is_admin = true      WHERE id = 'a0000000-0000-4000-8000-000000000001';
UPDATE public.profiles SET is_instructor = true WHERE id IN ('a0000000-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000003');

INSERT INTO public.courses (id, title, slug, is_published) VALUES
  ('c0000000-0000-4000-8000-00000000000a', 'Kurs A', 'test-omd-kurs-a', false),
  ('c0000000-0000-4000-8000-00000000000b', 'Kurs B', 'test-omd-kurs-b', false);
INSERT INTO public.course_instructors (course_id, user_id) VALUES
  ('c0000000-0000-4000-8000-00000000000a', 'a0000000-0000-4000-8000-000000000002'),
  ('c0000000-0000-4000-8000-00000000000b', 'a0000000-0000-4000-8000-000000000003');
INSERT INTO public.services (id, title, slug) VALUES
  ('50000000-0000-4000-8000-00000000000a', 'Tjänst', 'test-omd-tjanst');

INSERT INTO public.reviews (id, course_id, service_id, display_name, review_text, status) VALUES
  ('b0000000-0000-4000-8000-000000000001', 'c0000000-0000-4000-8000-00000000000a', NULL, 'A utkast',   'x', 'draft'),
  ('b0000000-0000-4000-8000-000000000002', 'c0000000-0000-4000-8000-00000000000a', NULL, 'A väntar',   'x', 'pending'),
  ('b0000000-0000-4000-8000-000000000003', 'c0000000-0000-4000-8000-00000000000a', NULL, 'A godkänd',  'x', 'approved'),
  ('b0000000-0000-4000-8000-000000000004', 'c0000000-0000-4000-8000-00000000000a', NULL, 'A dold',     'x', 'hidden'),
  ('b0000000-0000-4000-8000-000000000005', 'c0000000-0000-4000-8000-00000000000b', NULL, 'B väntar',   'x', 'pending'),
  ('b0000000-0000-4000-8000-000000000006', NULL, '50000000-0000-4000-8000-00000000000a', 'T väntar',   'x', 'pending');

CREATE FUNCTION pg_temp.as_user(p_uid uuid, p_sql text) RETURNS text
LANGUAGE plpgsql AS $$
DECLARE n int;
BEGIN
  PERFORM set_config('request.jwt.claims',
    CASE WHEN p_uid IS NULL THEN '' ELSE json_build_object('sub', p_uid, 'role', 'authenticated')::text END, true);
  SET LOCAL ROLE authenticated;
  BEGIN
    EXECUTE p_sql;
    GET DIAGNOSTICS n = ROW_COUNT;
    RESET ROLE;
    RETURN 'n=' || n;
  EXCEPTION WHEN OTHERS THEN
    RESET ROLE;
    RETURN 'fel ' || SQLSTATE || ': ' || SQLERRM;
  END;
END $$;
GRANT ALL ON FUNCTION pg_temp.as_user(uuid, text) TO PUBLIC;

CREATE FUNCTION pg_temp.expect(p_label text, p_got text, p_want text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  IF p_got NOT LIKE p_want THEN
    RAISE EXCEPTION '% — expected "%", got "%"', p_label, p_want, p_got;
  END IF;
  RAISE NOTICE 'OK % (%)', p_label, p_got;
END $$;

DO $$
DECLARE
  v_admin uuid := 'a0000000-0000-4000-8000-000000000001';
  v_a     uuid := 'a0000000-0000-4000-8000-000000000002';
  v_b     uuid := 'a0000000-0000-4000-8000-000000000003';
  v_part  uuid := 'a0000000-0000-4000-8000-000000000004';
BEGIN
  -- A sees pending + approved in course A, but not the draft, the hidden one, B's or the service's.
  PERFORM pg_temp.expect('1a A sees submitted/approved in its own course',
    pg_temp.as_user(v_a, 'SELECT 1 FROM public.reviews'), 'n=2');
  PERFORM pg_temp.expect('1e A does not see hidden',
    pg_temp.as_user(v_a, 'SELECT 1 FROM public.reviews WHERE status = ''hidden'''), 'n=0');
  PERFORM pg_temp.expect('1b A does not see drafts',
    pg_temp.as_user(v_a, 'SELECT 1 FROM public.reviews WHERE status = ''draft'''), 'n=0');
  PERFORM pg_temp.expect('1c A does not see B''s pending',
    pg_temp.as_user(v_a, 'SELECT 1 FROM public.reviews WHERE display_name = ''B väntar'''), 'n=0');
  PERFORM pg_temp.expect('1d A does not see a service review',
    pg_temp.as_user(v_a, 'SELECT 1 FROM public.reviews WHERE service_id IS NOT NULL'), 'n=0');

  -- B sees only its own
  -- Note: reviews_select (without TO) gives all roles approved reviews, so B also sees "A godkänd".
  -- What matters is therefore what is not approved: only B's own pending one.
  PERFORM pg_temp.expect('2a B sees only its own non-approved course review',
    pg_temp.as_user(v_b, 'SELECT 1 FROM public.reviews WHERE status <> ''approved'''), 'n=1');

  -- No write access
  PERFORM pg_temp.expect('3a A cannot approve',
    pg_temp.as_user(v_a, 'UPDATE public.reviews SET status = ''approved'' WHERE display_name = ''A väntar'''), 'n=0');
  PERFORM pg_temp.expect('3b A cannot delete',
    pg_temp.as_user(v_a, 'DELETE FROM public.reviews WHERE display_name = ''A väntar'''), 'n=0');
  PERFORM pg_temp.expect('3c A cannot create a review',
    pg_temp.as_user(v_a, 'INSERT INTO public.reviews (course_id, display_name, review_text, status) VALUES (''c0000000-0000-4000-8000-00000000000a'', ''Fusk'', ''x'', ''approved'')'), 'fel %');
  IF (SELECT status FROM public.reviews WHERE id = 'b0000000-0000-4000-8000-000000000002') <> 'pending' THEN
    RAISE EXCEPTION '3d status was changed by an instructor';
  END IF;
  RAISE NOTICE 'OK 3d status unchanged';

  -- Participant without a link sees only published; admin sees everything
  PERFORM pg_temp.expect('4a participant sees only approved',
    pg_temp.as_user(v_part, 'SELECT 1 FROM public.reviews'), 'n=1');
  PERFORM pg_temp.expect('4b admin sees everything',
    pg_temp.as_user(v_admin, 'SELECT 1 FROM public.reviews'), 'n=6');

  -- Revoked role ⇒ nothing extra (only published)
  -- Admin claims set explicitly, so that the protective trigger lets it through and the test does not depend on the order.
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_admin, 'role', 'authenticated')::text, true);
  UPDATE public.profiles SET is_instructor = false WHERE id = v_a;
  PERFORM pg_temp.expect('5a revoked instructor sees only approved',
    pg_temp.as_user(v_a, 'SELECT 1 FROM public.reviews'), 'n=1');
END $$;

ROLLBACK;
