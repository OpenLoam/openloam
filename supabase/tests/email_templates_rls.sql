-- SQL test for email_templates (migration 20261223090000).
-- Runs locally against `supabase start` (never against production):
--   docker exec -i supabase_db_<project_id> psql -U postgres -v ON_ERROR_STOP=1 -X < supabase/tests/email_templates_rls.sql
-- Everything happens in a transaction that is rolled back. Each check prints "OK ..." (NOTICE) or raises.
-- Roles as in PostgREST: SET LOCAL ROLE authenticated/anon + JWT claims with sub.
-- People: admin (1), instructor (2), participant (3).

BEGIN;

INSERT INTO auth.users (id, email, instance_id, aud, role)
VALUES
  ('a0000000-0000-4000-8000-000000000001', 'admin@test.invalid', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated'),
  ('a0000000-0000-4000-8000-000000000002', 'instr@test.invalid',  '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated'),
  ('a0000000-0000-4000-8000-000000000003', 'delt@test.invalid',   '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated');
INSERT INTO public.profiles (id, email)
SELECT id, email FROM auth.users WHERE email LIKE '%@test.invalid' ON CONFLICT (id) DO NOTHING;
UPDATE public.profiles SET is_admin = true WHERE id = 'a0000000-0000-4000-8000-000000000001';
UPDATE public.profiles SET is_instructor = true WHERE id = 'a0000000-0000-4000-8000-000000000002';

INSERT INTO public.email_templates (id, name, subject, html)
VALUES ('b0000000-0000-4000-8000-000000000001', 'Befintlig', 'Hej {{first_name}}', '<p>{{name}}</p>');

-- Runs p_sql as a signed-in user (or anon when p_uid is null); returns 'n=<rows>' or 'fel <SQLSTATE>'.
CREATE FUNCTION pg_temp.as_user(p_uid uuid, p_sql text) RETURNS text
LANGUAGE plpgsql AS $$
DECLARE n int;
BEGIN
  IF p_uid IS NULL THEN
    PERFORM set_config('request.jwt.claims', '{"role":"anon"}', true);
    SET LOCAL ROLE anon;
  ELSE
    PERFORM set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
  END IF;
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

-- anon: no privileges at all
SELECT pg_temp.expect('anon cannot read', pg_temp.as_user(NULL, $$SELECT 1 FROM public.email_templates$$), 'fel 42501');
SELECT pg_temp.expect('anon cannot insert', pg_temp.as_user(NULL, $$INSERT INTO public.email_templates (name) VALUES ('x')$$), 'fel 42501');
SELECT pg_temp.expect('anon cannot update', pg_temp.as_user(NULL, $$UPDATE public.email_templates SET name = 'x'$$), 'fel 42501');
SELECT pg_temp.expect('anon cannot delete', pg_temp.as_user(NULL, $$DELETE FROM public.email_templates$$), 'fel 42501');

-- Participant and instructor: RLS gives no rows and denies writes
SELECT pg_temp.expect('participant reads 0 rows', pg_temp.as_user('a0000000-0000-4000-8000-000000000003', $$SELECT 1 FROM public.email_templates$$), 'n=0');
SELECT pg_temp.expect('participant cannot insert', pg_temp.as_user('a0000000-0000-4000-8000-000000000003', $$INSERT INTO public.email_templates (name) VALUES ('x')$$), 'fel 42501');
SELECT pg_temp.expect('participant updates 0 rows', pg_temp.as_user('a0000000-0000-4000-8000-000000000003', $$UPDATE public.email_templates SET name = 'x'$$), 'n=0');
SELECT pg_temp.expect('participant deletes 0 rows', pg_temp.as_user('a0000000-0000-4000-8000-000000000003', $$DELETE FROM public.email_templates$$), 'n=0');
SELECT pg_temp.expect('instructor reads 0 rows', pg_temp.as_user('a0000000-0000-4000-8000-000000000002', $$SELECT 1 FROM public.email_templates$$), 'n=0');
SELECT pg_temp.expect('instructor cannot insert', pg_temp.as_user('a0000000-0000-4000-8000-000000000002', $$INSERT INTO public.email_templates (name) VALUES ('x')$$), 'fel 42501');
SELECT pg_temp.expect('instructor updates 0 rows', pg_temp.as_user('a0000000-0000-4000-8000-000000000002', $$UPDATE public.email_templates SET name = 'x'$$), 'n=0');
SELECT pg_temp.expect('instructor deletes 0 rows', pg_temp.as_user('a0000000-0000-4000-8000-000000000002', $$DELETE FROM public.email_templates$$), 'n=0');

-- Admin: everything
SELECT pg_temp.expect('admin reads', pg_temp.as_user('a0000000-0000-4000-8000-000000000001', $$SELECT 1 FROM public.email_templates$$), 'n=1');
SELECT pg_temp.expect('admin inserts', pg_temp.as_user('a0000000-0000-4000-8000-000000000001', $$INSERT INTO public.email_templates (name, subject, html, email_type) VALUES ('Ny', 'A', '<p>B</p>', 'kursinfo')$$), 'n=1');
SELECT pg_temp.expect('admin updates', pg_temp.as_user('a0000000-0000-4000-8000-000000000001', $$UPDATE public.email_templates SET name = 'Nytt namn' WHERE name = 'Ny'$$), 'n=1');
SELECT pg_temp.expect('admin deletes', pg_temp.as_user('a0000000-0000-4000-8000-000000000001', $$DELETE FROM public.email_templates WHERE name = 'Nytt namn'$$), 'n=1');

-- Constraints
SELECT pg_temp.expect('empty name is rejected', pg_temp.as_user('a0000000-0000-4000-8000-000000000001', $$INSERT INTO public.email_templates (name) VALUES ('   ')$$), 'fel 23514');
SELECT pg_temp.expect('unknown email_type is rejected', pg_temp.as_user('a0000000-0000-4000-8000-000000000001', $$INSERT INTO public.email_templates (name, email_type) VALUES ('x', 'okand')$$), 'fel 23514');

-- updated_at moves on update
UPDATE public.email_templates SET updated_at = '2020-01-01' WHERE id = 'b0000000-0000-4000-8000-000000000001';
UPDATE public.email_templates SET name = 'Andrad' WHERE id = 'b0000000-0000-4000-8000-000000000001';
SELECT pg_temp.expect('updated_at is refreshed by the trigger',
  (SELECT (updated_at > '2020-01-02')::text FROM public.email_templates WHERE id = 'b0000000-0000-4000-8000-000000000001'), 'true');

-- sent_emails keeps the English version: columns exist, nullable, still admin-only
SELECT pg_temp.expect('sent_emails has subject_en and html_en',
  (SELECT count(*)::text FROM information_schema.columns
   WHERE table_schema = 'public' AND table_name = 'sent_emails' AND column_name IN ('subject_en', 'html_en')), '2');
SELECT pg_temp.expect('participant cannot read sent_emails English columns',
  pg_temp.as_user('a0000000-0000-4000-8000-000000000003', $$SELECT html_en FROM public.sent_emails$$), 'n=0');

ROLLBACK;
