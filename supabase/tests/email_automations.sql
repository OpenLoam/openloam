-- SQL test for automatic emails (migrations 20261223170000 and 20261223190000). Local only:
--   docker exec -i supabase_db_<project_id> psql -U postgres -v ON_ERROR_STOP=1 -X < supabase/tests/email_automations.sql
-- Everything is rolled back. Each check prints "OK ..." or raises.
BEGIN;
CREATE FUNCTION pg_temp.expect(p_what text, p_got text, p_want text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF p_got IS DISTINCT FROM p_want THEN RAISE EXCEPTION 'FAIL %: got %, want %', p_what, p_got, p_want; END IF;
  RAISE NOTICE 'OK %', p_what;
END $$;
CREATE FUNCTION pg_temp.as_user(p_uid uuid, p_sql text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE n int;
BEGIN
  IF p_uid IS NULL THEN PERFORM set_config('request.jwt.claims', '{"role":"anon"}', true); SET LOCAL ROLE anon;
  ELSE PERFORM set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true); SET LOCAL ROLE authenticated; END IF;
  BEGIN EXECUTE p_sql; GET DIAGNOSTICS n = ROW_COUNT; RESET ROLE; RETURN 'n=' || n;
  EXCEPTION WHEN OTHERS THEN RESET ROLE; RETURN 'error ' || SQLSTATE; END;
END $$;
-- "rule:person" for what a run reserves, sorted
CREATE FUNCTION pg_temp.claim(p_limit int DEFAULT 100) RETURNS text LANGUAGE sql AS $$
  SELECT COALESCE(string_agg(a.name || ':' || split_part(c.email, '@', 1), ' ' ORDER BY a.name, c.email), '')
    FROM claim_email_automations(p_limit) c JOIN email_automations a ON a.id = c.automation_id $$;

INSERT INTO auth.users (id, email, instance_id, aud, role)
SELECT ('a0000000-0000-4000-8000-00000000000' || n)::uuid, u || '@test.invalid', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated'
  FROM (VALUES (1,'admin'),(2,'instr'),(3,'anna'),(4,'bo'),(5,'cia'),(6,'dan')) v(n, u);
INSERT INTO public.profiles (id, email) SELECT id, email FROM auth.users WHERE email LIKE '%@test.invalid' ON CONFLICT (id) DO NOTHING;
UPDATE public.profiles SET is_admin = true WHERE email = 'admin@test.invalid';
UPDATE public.profiles SET is_instructor = true WHERE email = 'instr@test.invalid';
UPDATE public.email_automations SET enabled = false; -- the test's own rules only
DELETE FROM public.admin_settings WHERE key IN ('email_automations', 'modules');

INSERT INTO public.courses (id, title, slug) VALUES ('c0000000-0000-4000-8000-000000000001', 'K1', 'auto-k1'), ('c0000000-0000-4000-8000-000000000002', 'K2', 'auto-k2');
INSERT INTO public.cohorts (id, course_id, name, start_date) VALUES
  ('d0000000-0000-4000-8000-000000000001', 'c0000000-0000-4000-8000-000000000001', 'A', current_date),
  ('d0000000-0000-4000-8000-000000000002', 'c0000000-0000-4000-8000-000000000002', 'B', current_date);
INSERT INTO public.modules (id, course_id, title) VALUES ('e0000000-0000-4000-8000-000000000001', 'c0000000-0000-4000-8000-000000000001', 'M');
INSERT INTO public.lessons (id, module_id, title) VALUES
  ('f0000000-0000-4000-8000-000000000001', 'e0000000-0000-4000-8000-000000000001', 'L1'),
  ('f0000000-0000-4000-8000-000000000002', 'e0000000-0000-4000-8000-000000000001', 'L2');
-- anna: enrolled 25 h ago. bo: 23 h ago. cia: 25 h ago but removed. dan: 40 days ago.
INSERT INTO public.enrollments (user_id, course_id, cohort_id, enrolled_at, payment_status, status_before_removal, removed_at) VALUES
  ('a0000000-0000-4000-8000-000000000003', 'c0000000-0000-4000-8000-000000000001', 'd0000000-0000-4000-8000-000000000001', now() - interval '25 hours', 'free', NULL, NULL),
  ('a0000000-0000-4000-8000-000000000004', 'c0000000-0000-4000-8000-000000000001', 'd0000000-0000-4000-8000-000000000001', now() - interval '23 hours', 'paid', NULL, NULL),
  ('a0000000-0000-4000-8000-000000000005', 'c0000000-0000-4000-8000-000000000001', 'd0000000-0000-4000-8000-000000000001', now() - interval '25 hours', 'removed', 'free', now()),
  ('a0000000-0000-4000-8000-000000000006', 'c0000000-0000-4000-8000-000000000001', 'd0000000-0000-4000-8000-000000000001', now() - interval '40 days', 'invoiced', NULL, NULL);
INSERT INTO public.email_templates (id, name, subject, html) VALUES ('b0000000-0000-4000-8000-000000000001', 'T', 'S', '<p>x</p>');

INSERT INTO public.email_automations (id, name, trigger_type, offset_hours, template_id, course_id) VALUES
  ('10000000-0000-4000-8000-000000000001', 'day', 'enrolled', 24, 'b0000000-0000-4000-8000-000000000001', NULL),
  ('10000000-0000-4000-8000-000000000002', 'done', 'course_completed', 0, 'b0000000-0000-4000-8000-000000000001', 'c0000000-0000-4000-8000-000000000001');
INSERT INTO public.email_automations (id, name, trigger_type, offset_hours, template_id) VALUES
  ('10000000-0000-4000-8000-000000000003', 'event', 'before_event', 48, 'b0000000-0000-4000-8000-000000000001');

SELECT pg_temp.expect('new rules are off', (SELECT string_agg(enabled::text, ',') FROM public.email_automations WHERE id::text LIKE '10000000%'), 'false,false,false');
SELECT pg_temp.expect('nothing is sent while off', pg_temp.claim(), '');

UPDATE public.email_automations SET enabled = true WHERE name = 'day';
SELECT pg_temp.expect('switching on never reaches back', pg_temp.claim(), '');
UPDATE public.email_automations SET enabled_at = now() - interval '9 days' WHERE name = 'day';
SELECT pg_temp.expect('enabled_at cannot be set by the caller', (SELECT (enabled_at = now())::text FROM public.email_automations WHERE name = 'day'), 'true');

-- From here on the rules have been on for 100 days.
CREATE FUNCTION pg_temp.age_rules() RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  ALTER TABLE public.email_automations DISABLE TRIGGER email_automations_enabled_at;
  UPDATE public.email_automations SET enabled = true, enabled_at = now() - interval '100 days' WHERE id::text LIKE '10000000%';
  ALTER TABLE public.email_automations ENABLE TRIGGER email_automations_enabled_at;
END $$;
SELECT pg_temp.age_rules();
UPDATE public.email_automations SET name = 'day' WHERE name = 'day';
SELECT pg_temp.expect('renaming keeps the start', (SELECT (enabled_at < now() - interval '99 days')::text FROM public.email_automations WHERE name = 'day'), 'true');

-- The module: off stops the sending whatever the rules and the mailings module say
SELECT pg_temp.expect('module setting ' || COALESCE(v, '(missing)'), _email_automations_on(v)::text, w) FROM (VALUES
  (NULL, 'true'), ('{broken', 'true'), ('null', 'true'), ('{"v":1}', 'true'), ('{"v":2,"enabled":{"automations":false}}', 'true'),
  ('{"v":1,"enabled":{"automations":"false"}}', 'true'), ('{"v":1,"enabled":{"newsletter":false}}', 'true'),
  ('{"v":1,"enabled":{"automations":false,"newsletter":true}}', 'false')) x(v, w);
INSERT INTO public.admin_settings (key, value) VALUES ('modules', '{"v":1,"enabled":{"automations":false}}');
SELECT pg_temp.expect('nothing is sent while the module is off', pg_temp.claim(), '');
SELECT pg_temp.expect('the rules stay on meanwhile', (SELECT bool_and(enabled)::text FROM public.email_automations WHERE id::text LIKE '10000000%'), 'true');
UPDATE public.email_automations SET enabled = false WHERE name = 'done';
SELECT pg_temp.expect('admin switches the module on', pg_temp.as_user('a0000000-0000-4000-8000-000000000001',
  $q$UPDATE public.admin_settings SET value = '{"v":1,"enabled":{"newsletter":false}}' WHERE key = 'modules'$q$), 'n=1');
SELECT pg_temp.expect('the module does not reach back either', pg_temp.claim(), '');
SELECT pg_temp.expect('only rules that were on are on again', (SELECT string_agg(name || (enabled_at = now())::text, ',' ORDER BY name) FROM public.email_automations WHERE id::text LIKE '10000000%' AND enabled), 'daytrue,eventtrue');
SELECT pg_temp.age_rules();
UPDATE public.admin_settings SET value = '{"v":1,"enabled":{"newsletter":false,"blog":false}}' WHERE key = 'modules';
SELECT pg_temp.expect('other modules do not restart the rules', (SELECT bool_and(enabled_at < now() - interval '99 days')::text FROM public.email_automations WHERE id::text LIKE '10000000%'), 'true');

-- Also proves that the mailings module does not matter: it is off from here on.
SELECT pg_temp.expect('due only: not too early, not removed, not weeks late', pg_temp.claim(), 'day:anna');
SELECT pg_temp.expect('the same mail is never reserved twice', pg_temp.claim(), '');

SELECT finish_email_automations('{}', (SELECT array_agg(id) FROM public.email_automation_log), '{}');
SELECT pg_temp.expect('a refused mail waits an hour', pg_temp.claim(), '');
UPDATE public.email_automation_log SET updated_at = now() - interval '2 hours';
SELECT pg_temp.expect('then it is tried again', pg_temp.claim(), 'day:anna');
SELECT finish_email_automations('{}', (SELECT array_agg(id) FROM public.email_automation_log), '{}');
UPDATE public.email_automation_log SET updated_at = now() - interval '2 hours', attempts = 3;
SELECT pg_temp.expect('but at most three times', pg_temp.claim(), '');
UPDATE public.email_automation_log SET status = 'sent';
SELECT finish_email_automations('{}', (SELECT array_agg(id) FROM public.email_automation_log), '{}');
SELECT pg_temp.expect('a sent mail cannot become failed', (SELECT string_agg(status, ',') FROM public.email_automation_log), 'sent');

-- Completion: all lessons, not some of them
INSERT INTO public.lesson_progress (user_id, lesson_id, completed_at) VALUES ('a0000000-0000-4000-8000-000000000006', 'f0000000-0000-4000-8000-000000000001', now() - interval '3 hours');
SELECT pg_temp.expect('half a course is not completed', pg_temp.claim(), '');
INSERT INTO public.lesson_progress (user_id, lesson_id, completed_at) VALUES ('a0000000-0000-4000-8000-000000000006', 'f0000000-0000-4000-8000-000000000002', now() - interval '1 hour');
SELECT pg_temp.expect('a completed course is', pg_temp.claim(), 'done:dan');

-- Events: one 47 h away (due), one 60 h away, one cancelled date, one unpaid signup
INSERT INTO public.events (id, title, start_time, is_published) VALUES
  ('20000000-0000-4000-8000-000000000001', 'E1', now() + interval '47 hours', true),
  ('20000000-0000-4000-8000-000000000002', 'E2', now() + interval '60 hours', true),
  ('20000000-0000-4000-8000-000000000003', 'E3', now() + interval '47 hours', true);
INSERT INTO public.event_signups (event_id, event_date, user_id, payment_status)
SELECT id, (start_time AT TIME ZONE 'Europe/Stockholm')::date, 'a0000000-0000-4000-8000-000000000003', 'paid' FROM public.events WHERE id::text LIKE '20000000%';
INSERT INTO public.event_signups (event_id, event_date, user_id, payment_status)
SELECT id, (start_time AT TIME ZONE 'Europe/Stockholm')::date, 'a0000000-0000-4000-8000-000000000004', 'pending' FROM public.events WHERE title = 'E1' AND id::text LIKE '20000000%';
INSERT INTO public.event_exceptions (event_id, exception_date) SELECT id, (start_time AT TIME ZONE 'Europe/Stockholm')::date FROM public.events WHERE id = '20000000-0000-4000-8000-000000000003';
SELECT pg_temp.expect('before an event: paid, in time and not cancelled', pg_temp.claim(), 'event:anna');
SELECT pg_temp.expect('the event was E1', (SELECT ref_id::text FROM public.email_automation_log l JOIN public.email_automations a ON a.id = l.automation_id WHERE a.name = 'event'), '20000000-0000-4000-8000-000000000001');

-- Daily limit
DELETE FROM public.email_automation_log;
INSERT INTO public.admin_settings (key, value) VALUES ('email_automations', '{"v":1,"daily_limit":2}');
SELECT pg_temp.expect('waiting mails are counted', (SELECT count(*)::text FROM _email_automations_due()), '3');
SELECT pg_temp.expect('the daily limit holds', (SELECT count(*)::text FROM claim_email_automations(100)), '2');
SELECT pg_temp.expect('also in the next run', (SELECT count(*)::text FROM claim_email_automations(100)), '0');
UPDATE public.admin_settings SET value = '{broken' WHERE key = 'email_automations';
SELECT pg_temp.expect('a broken setting gives the default', _email_automations_limit()::text, '50');

-- Access
SELECT pg_temp.expect('anon reads nothing', pg_temp.as_user(NULL, 'SELECT * FROM public.email_automations'), 'error 42501');
SELECT pg_temp.expect('anon cannot read the log', pg_temp.as_user(NULL, 'SELECT * FROM public.email_automation_log'), 'error 42501');
SELECT pg_temp.expect('a participant sees no rules', pg_temp.as_user('a0000000-0000-4000-8000-000000000003', 'SELECT * FROM public.email_automations'), 'n=0');
SELECT pg_temp.expect('a participant sees no log, not even their own', pg_temp.as_user('a0000000-0000-4000-8000-000000000003', 'SELECT * FROM public.email_automation_log'), 'n=0');
SELECT pg_temp.expect('an instructor sees no rules', pg_temp.as_user('a0000000-0000-4000-8000-000000000002', 'SELECT * FROM public.email_automations'), 'n=0');
SELECT pg_temp.expect('an instructor cannot switch on', pg_temp.as_user('a0000000-0000-4000-8000-000000000002', 'UPDATE public.email_automations SET enabled = true'), 'n=0');
SELECT pg_temp.expect('a participant cannot create', pg_temp.as_user('a0000000-0000-4000-8000-000000000003', $q$INSERT INTO public.email_automations (name, trigger_type, template_id) VALUES ('x', 'enrolled', 'b0000000-0000-4000-8000-000000000001')$q$), 'error 42501');
SELECT pg_temp.expect('admin can create', pg_temp.as_user('a0000000-0000-4000-8000-000000000001', $q$INSERT INTO public.email_automations (name, trigger_type, template_id) VALUES ('x', 'enrolled', 'b0000000-0000-4000-8000-000000000001')$q$), 'n=1');
SELECT pg_temp.expect('admin cannot write the log', pg_temp.as_user('a0000000-0000-4000-8000-000000000001', 'DELETE FROM public.email_automation_log'), 'error 42501');
SELECT pg_temp.expect('admin cannot reserve mails', pg_temp.as_user('a0000000-0000-4000-8000-000000000001', 'SELECT * FROM public.claim_email_automations(1)'), 'error 42501');
SELECT pg_temp.expect('a participant gets no numbers', pg_temp.as_user('a0000000-0000-4000-8000-000000000003', 'SELECT * FROM public.email_automation_stats()'), 'error 42501');
SELECT pg_temp.expect('admin gets numbers', left(pg_temp.as_user('a0000000-0000-4000-8000-000000000001', 'SELECT * FROM public.email_automation_stats()'), 2), 'n=');
SELECT pg_temp.expect('a template in use cannot be deleted', pg_temp.as_user('a0000000-0000-4000-8000-000000000001', $q$DELETE FROM public.email_templates WHERE id = 'b0000000-0000-4000-8000-000000000001'$q$), 'error 23503');
ROLLBACK;
