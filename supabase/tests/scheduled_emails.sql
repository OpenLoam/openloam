-- SQL test for scheduled mailings and campaign emails (migration 20261223230000). Local only:
--   docker exec -i supabase_db_<project_id> psql -U postgres -v ON_ERROR_STOP=1 -X < supabase/tests/scheduled_emails.sql
-- Everything is rolled back. Each check prints "OK ..." or raises.
BEGIN;
CREATE FUNCTION pg_temp.expect(p_what text, p_got text, p_want text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF p_got IS DISTINCT FROM p_want THEN RAISE EXCEPTION 'FAIL %: got %, want %', p_what, p_got, p_want; END IF;
  RAISE NOTICE 'OK %', p_what;
END $$;
CREATE FUNCTION pg_temp.as_user(p_uid uuid, p_sql text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE n int; r text;
BEGIN
  IF p_uid IS NULL THEN PERFORM set_config('request.jwt.claims', '{"role":"anon"}', true); SET LOCAL ROLE anon;
  ELSE PERFORM set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true); SET LOCAL ROLE authenticated; END IF;
  BEGIN EXECUTE p_sql; GET DIAGNOSTICS n = ROW_COUNT; r := 'n=' || n;
  EXCEPTION WHEN OTHERS THEN r := 'error ' || SQLSTATE; END;
  RESET ROLE; PERFORM set_config('request.jwt.claims', '', true); RETURN r;
END $$;
-- What a run reserves, sorted
CREATE FUNCTION pg_temp.claim(p_limit int DEFAULT 20) RETURNS text LANGUAGE sql AS $$
  SELECT COALESCE(string_agg(COALESCE(s.subject, e.subject), ' ' ORDER BY COALESCE(s.subject, e.subject)), '')
    FROM claim_scheduled_emails(p_limit) c
    LEFT JOIN scheduled_emails s ON c.kind = 'mailing' AND s.id = c.id
    LEFT JOIN campaign_emails e ON c.kind = 'campaign' AND e.id = c.id $$;
CREATE FUNCTION pg_temp.modules(p text) RETURNS void LANGUAGE sql AS $$
  INSERT INTO admin_settings (key, value) VALUES ('modules', p) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value $$;

INSERT INTO auth.users (id, email, instance_id, aud, role)
SELECT ('a0000000-0000-4000-8000-00000000000' || n)::uuid, u || '@test.invalid', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated'
  FROM (VALUES (1,'admin'),(2,'instr'),(3,'anna')) v(n, u);
INSERT INTO public.profiles (id, email) SELECT id, email FROM auth.users WHERE email LIKE '%@test.invalid' ON CONFLICT (id) DO NOTHING;
UPDATE public.profiles SET is_admin = true WHERE email = 'admin@test.invalid';
UPDATE public.profiles SET is_instructor = true WHERE email = 'instr@test.invalid';
DELETE FROM public.admin_settings WHERE key = 'modules';
UPDATE public.campaign_emails SET status = 'cancelled' WHERE status = 'pending'; -- the test's own only (rolled back)
INSERT INTO public.courses (id, title, slug) VALUES ('c0000000-0000-4000-8000-000000000001', 'K1', 'sched-k1');
INSERT INTO public.campaigns (id, name, slug, title, starts_at, ends_at, status) VALUES
  ('d0000000-0000-4000-8000-000000000001', 'A', 'sched-a', 'A', now(), now() + interval '1 day', 'active'),
  ('d0000000-0000-4000-8000-000000000002', 'D', 'sched-d', 'D', now(), now() + interval '1 day', 'draft'),
  ('d0000000-0000-4000-8000-000000000003', 'C', 'sched-c', 'C', now(), now() + interval '1 day', 'cancelled');

-- ── Access ──
\set ins 'INSERT INTO public.scheduled_emails (send_at, subject, html, recipient_type, email_type) VALUES (now() + interval ''1 day'', ''x'', ''<p>x</p>'', ''all'', ''nyheter'')'
SELECT pg_temp.expect('admin schedules', pg_temp.as_user('a0000000-0000-4000-8000-000000000001', :'ins'), 'n=1');
SELECT pg_temp.expect('who scheduled it is stored', (SELECT created_by::text FROM scheduled_emails), 'a0000000-0000-4000-8000-000000000001');
SELECT pg_temp.expect('instructor may not schedule', pg_temp.as_user('a0000000-0000-4000-8000-000000000002', :'ins'), 'error 42501');
SELECT pg_temp.expect('participant may not schedule', pg_temp.as_user('a0000000-0000-4000-8000-000000000003', :'ins'), 'error 42501');
SELECT pg_temp.expect('anon may not schedule', pg_temp.as_user(NULL, :'ins'), 'error 42501');
SELECT pg_temp.expect('anon may not read', pg_temp.as_user(NULL, 'SELECT * FROM scheduled_emails'), 'error 42501');
SELECT pg_temp.expect('participant sees nothing', pg_temp.as_user('a0000000-0000-4000-8000-000000000003', 'SELECT * FROM scheduled_emails'), 'n=0');
SELECT pg_temp.expect('participant deletes nothing', pg_temp.as_user('a0000000-0000-4000-8000-000000000003', 'DELETE FROM scheduled_emails'), 'n=0');
SELECT pg_temp.expect('admin may not set the status', pg_temp.as_user('a0000000-0000-4000-8000-000000000001', 'UPDATE scheduled_emails SET status = ''sent'''), 'error 42501');
SELECT pg_temp.expect('admin changes a waiting one', pg_temp.as_user('a0000000-0000-4000-8000-000000000001', 'UPDATE scheduled_emails SET subject = ''y'''), 'n=1');
SELECT pg_temp.expect('claim is for the server only', pg_temp.as_user('a0000000-0000-4000-8000-000000000001', 'SELECT * FROM claim_scheduled_emails()'), 'error 42501');
SELECT pg_temp.expect('course mailing needs a course', pg_temp.as_user('a0000000-0000-4000-8000-000000000001', replace(:'ins', '''all''', '''course''')), 'error 23514');
SELECT pg_temp.expect('sender address may not carry a header', pg_temp.as_user('a0000000-0000-4000-8000-000000000001',
  'UPDATE scheduled_emails SET from_email = E''a@x.test\nBcc: b@x.test'''), 'error 23514');
SELECT pg_temp.expect('an ordinary sender address is fine', pg_temp.as_user('a0000000-0000-4000-8000-000000000001', 'UPDATE scheduled_emails SET from_email = ''a.b@x-y.test'''), 'n=1');
-- Versions in further languages (20261229150000), here and on templates.
SELECT pg_temp.expect('admin saves a Spanish version', pg_temp.as_user('a0000000-0000-4000-8000-000000000001', 'UPDATE scheduled_emails SET translations = ''{"es":{"subject":"Hola","html":"<p>x</p>"}}'''), 'n=1');
SELECT pg_temp.expect('Swedish is never a translation', pg_temp.as_user('a0000000-0000-4000-8000-000000000001', 'UPDATE scheduled_emails SET translations = ''{"sv":{"subject":"Hej"}}'''), 'error 23514');
SELECT pg_temp.expect('a template too', pg_temp.as_user('a0000000-0000-4000-8000-000000000001', 'INSERT INTO email_templates (name, translations) VALUES (''T'', ''{"es":{"subject":"Hola"}}'')'), 'n=1');
SELECT pg_temp.expect('an instructor may not', pg_temp.as_user('a0000000-0000-4000-8000-000000000002', 'INSERT INTO email_templates (name, translations) VALUES (''T'', ''{}'')'), 'error 42501');
DELETE FROM public.scheduled_emails;

-- ── What is due ──
INSERT INTO public.scheduled_emails (subject, html, recipient_type, email_type, send_at) VALUES
  ('m-now', 'x', 'all', 'nyheter', now() - interval '1 minute'), ('m-later', 'x', 'all', 'nyheter', now() + interval '1 minute'),
  ('m-old', 'x', 'all', 'nyheter', now() - interval '7 hours');
INSERT INTO public.campaign_emails (campaign_id, subject, html_body, send_at) VALUES
  ('d0000000-0000-4000-8000-000000000001', 'c-now', 'x', now() - interval '5 hours'),
  ('d0000000-0000-4000-8000-000000000001', 'c-later', 'x', now() + interval '1 hour'),
  ('d0000000-0000-4000-8000-000000000001', 'c-old', 'x', now() - interval '50 days'),
  ('d0000000-0000-4000-8000-000000000001', 'c-empty', '', now()),
  ('d0000000-0000-4000-8000-000000000002', 'c-draft', 'x', now()),
  ('d0000000-0000-4000-8000-000000000003', 'c-cancelled', 'x', now());
SELECT pg_temp.modules('{"v":1,"enabled":{"newsletter":false,"campaigns":false}}');
SELECT pg_temp.expect('both modules off: nothing', pg_temp.claim(), '');
SELECT pg_temp.modules('{"v":1,"enabled":{"newsletter":false}}');
SELECT pg_temp.expect('mailings off: only campaign emails', pg_temp.claim(), 'c-now');
SELECT pg_temp.modules('{"v":1,"enabled":{"campaigns":false}}');
SELECT pg_temp.expect('campaigns off: only mailings', pg_temp.claim(), 'm-now');
SELECT pg_temp.modules('trasigt');
SELECT pg_temp.expect('never reserved twice; future, old, empty, draft and cancelled stay', pg_temp.claim(), '');
SELECT pg_temp.expect('reserved = sending', (SELECT status || (claimed_at IS NOT NULL) FROM scheduled_emails WHERE subject = 'm-now'), 'sendingtrue');
SELECT pg_temp.expect('admin may not change one that is being sent', pg_temp.as_user('a0000000-0000-4000-8000-000000000001', 'UPDATE scheduled_emails SET subject = ''z'' WHERE subject = ''m-now'''), 'n=0');
SELECT pg_temp.expect('nor remove it', pg_temp.as_user('a0000000-0000-4000-8000-000000000001', 'DELETE FROM scheduled_emails WHERE subject = ''m-now'''), 'n=0');
UPDATE scheduled_emails SET claimed_at = now() - interval '2 hours' WHERE subject = 'm-now';
SELECT pg_temp.expect('an interrupted one can be removed', pg_temp.as_user('a0000000-0000-4000-8000-000000000001', 'DELETE FROM scheduled_emails WHERE subject = ''m-now'''), 'n=1');
SELECT pg_temp.expect('one that is not sent can be removed', pg_temp.as_user('a0000000-0000-4000-8000-000000000001', 'DELETE FROM scheduled_emails WHERE subject = ''m-later'''), 'n=1');
INSERT INTO public.scheduled_emails (subject, html, recipient_type, email_type, send_at) VALUES
  ('l2', 'x', 'all', 'nyheter', now() - interval '1 minute'), ('l1', 'x', 'all', 'nyheter', now() - interval '2 minutes');
SELECT pg_temp.expect('one at a time, oldest first', pg_temp.claim(1), 'l1');
SELECT pg_temp.expect('then the next', pg_temp.claim(1), 'l2');
SELECT pg_temp.expect('the automatic emails read the module as before',
  concat(_email_automations_on('{"v":1,"enabled":{"automations":false}}'), _email_automations_on('{"v":2,"enabled":{"automations":false}}'), _email_automations_on(NULL), _email_automations_on('x')), 'fttt');

-- A mailing to a course disappears with the course, instead of going to everyone
INSERT INTO public.scheduled_emails (subject, html, recipient_type, course_id, email_type, send_at) VALUES ('k', 'x', 'course', 'c0000000-0000-4000-8000-000000000001', 'kursinfo', now() + interval '1 day');
DELETE FROM public.courses WHERE id = 'c0000000-0000-4000-8000-000000000001';
SELECT pg_temp.expect('the course is gone, so is its mailing', (SELECT count(*)::text FROM scheduled_emails WHERE subject = 'k'), '0');

-- ── Saving a campaign ──
DELETE FROM public.campaign_emails WHERE campaign_id = 'd0000000-0000-4000-8000-000000000001';
INSERT INTO public.campaign_emails (id, campaign_id, subject, html_body, send_at, status) VALUES
  ('e0000000-0000-4000-8000-000000000001', 'd0000000-0000-4000-8000-000000000001', 'sent-meanwhile', 'x', now(), 'sent'),
  ('e0000000-0000-4000-8000-000000000002', 'd0000000-0000-4000-8000-000000000001', 'keep', 'x', now() + interval '1 day', 'pending'),
  ('e0000000-0000-4000-8000-000000000003', 'd0000000-0000-4000-8000-000000000001', 'drop', 'x', now() + interval '1 day', 'pending');
SELECT pg_temp.expect('admin saves', pg_temp.as_user('a0000000-0000-4000-8000-000000000001', $q$
  SELECT sync_campaign_emails('d0000000-0000-4000-8000-000000000001', '[
    {"id":"e0000000-0000-4000-8000-000000000001","subject":"again","html_body":"x","send_at":"2030-01-01T10:00:00Z"},
    {"id":"e0000000-0000-4000-8000-000000000002","subject":"kept","html_body":"x","html_body_en":"en","send_at":"2030-01-01T10:00:00Z","recipient_type":"campaign_leads","purpose":"info"},
    {"subject":"new","html_body":"x","send_at":"2030-01-02T10:00:00Z"}]'::jsonb)$q$), 'n=1');
SELECT pg_temp.expect('one sent while the form was open is not sent again; the rest follow the form',
  (SELECT string_agg(subject || ':' || status || ':' || purpose, ' ' ORDER BY subject) FROM campaign_emails WHERE campaign_id = 'd0000000-0000-4000-8000-000000000001'),
  'kept:pending:info new:pending:marketing sent-meanwhile:sent:marketing');
SELECT pg_temp.expect('others may not save', pg_temp.as_user('a0000000-0000-4000-8000-000000000003', $q$SELECT sync_campaign_emails('d0000000-0000-4000-8000-000000000001', '[]'::jsonb)$q$), 'error P0001');
ROLLBACK;
