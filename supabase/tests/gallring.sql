-- SQL test: purging of leads and email/reminder logs (migration 20261217100000).
-- Runs locally against `supabase start` (never against production):
--   docker exec -i supabase_db_<project_id> psql -U postgres -v ON_ERROR_STOP=1 -X < supabase/tests/gallring.sql
-- Everything happens in a transaction that is rolled back. Every check prints "OK ..." (NOTICE)
-- or raises an error that stops the script.

BEGIN;

-- Own test data: a campaign and leads in different states (default periods: leads 24 months, logs 12 months).
DELETE FROM public.admin_settings WHERE key = 'retention';

INSERT INTO public.campaigns (id, name, slug, title, starts_at, ends_at)
VALUES ('c3710000-0000-4000-8000-000000000001', 'T371', 't371', 'T371', now() - interval '3 years', now() + interval '1 day');

INSERT INTO auth.users (id, email, instance_id, aud, role)
VALUES ('a3710000-0000-4000-8000-000000000001', 'konto371@test.invalid', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated');
INSERT INTO public.profiles (id, email) VALUES ('a3710000-0000-4000-8000-000000000001', 'konto371@test.invalid') ON CONFLICT (id) DO NOTHING;

INSERT INTO public.campaign_leads (id, campaign_id, email, name, user_id, subscribed_to_newsletter, created_at, campaign_unsubscribed_at, freebie_enrollment_status) VALUES
  ('d3710000-0000-4000-8000-000000000001', 'c3710000-0000-4000-8000-000000000001', 'gammal@test.invalid',     'Gammal',   NULL, false, now() - interval '25 months', NULL, NULL),
  ('d3710000-0000-4000-8000-000000000002', 'c3710000-0000-4000-8000-000000000001', 'ny@test.invalid',         'Ny',       NULL, false, now() - interval '23 months', NULL, NULL),
  ('d3710000-0000-4000-8000-000000000003', 'c3710000-0000-4000-8000-000000000001', 'prenumerant@test.invalid','Pren',     NULL, true,  now() - interval '30 months', NULL, NULL),
  ('d3710000-0000-4000-8000-000000000004', 'c3710000-0000-4000-8000-000000000001', 'konto371@test.invalid',   'Konto',    'a3710000-0000-4000-8000-000000000001', false, now() - interval '30 months', NULL, 'enrolled'),
  ('d3710000-0000-4000-8000-000000000005', 'c3710000-0000-4000-8000-000000000001', 'avreg-gammal@test.invalid','Avreg',   NULL, false, now() - interval '30 months', now() - interval '26 months', 'no_account'),
  ('d3710000-0000-4000-8000-000000000006', 'c3710000-0000-4000-8000-000000000001', 'avreg-ny@test.invalid',   'Avreg Ny', NULL, false, now() - interval '30 months', now() - interval '2 months', NULL),
  ('d3710000-0000-4000-8000-000000000007', 'c3710000-0000-4000-8000-000000000001', 'avreg-pren@test.invalid','Avreg Pren', NULL, true, now() - interval '30 months', now() - interval '26 months', NULL);

INSERT INTO public.sent_emails (id, subject, html, sent_at) VALUES
  ('e3710000-0000-4000-8000-000000000001', 'gammal', '<p>x</p>', now() - interval '13 months'),
  ('e3710000-0000-4000-8000-000000000002', 'ny',     '<p>x</p>', now() - interval '11 months');

INSERT INTO public.courses (id, title, slug, is_published, is_free) VALUES ('c3710000-0000-4000-8000-0000000000aa', 'K371', 't371-k', true, false);
INSERT INTO public.inactivity_reminder_sent (user_id, course_id, sent_at)
VALUES ('a3710000-0000-4000-8000-000000000001', 'c3710000-0000-4000-8000-0000000000aa', now() - interval '40 months');

DO $t$
DECLARE
  r jsonb;
  n integer;
BEGIN
  r := public.purge_expired_data();
  IF (r->>'leads_months')::int <> 24 OR (r->>'logs_months')::int <> 12 THEN RAISE EXCEPTION 'default periods wrong: %', r; END IF;
  RAISE NOTICE 'OK 1: default periods 24/12 without a setting';

  IF EXISTS (SELECT 1 FROM public.campaign_leads WHERE id = 'd3710000-0000-4000-8000-000000000001') THEN RAISE EXCEPTION 'old lead remains'; END IF;
  RAISE NOTICE 'OK 2: old lead without account/consent deleted';

  SELECT count(*) INTO n FROM public.campaign_leads WHERE id IN
    ('d3710000-0000-4000-8000-000000000002','d3710000-0000-4000-8000-000000000003','d3710000-0000-4000-8000-000000000004');
  IF n <> 3 THEN RAISE EXCEPTION 'lead that should be kept was deleted (% of 3 left)', n; END IF;
  RAISE NOTICE 'OK 3: new lead, subscriber and account-linked lead are kept';

  IF NOT EXISTS (SELECT 1 FROM public.campaign_leads WHERE id = 'd3710000-0000-4000-8000-000000000005'
                   AND name IS NULL AND user_id IS NULL AND freebie_enrollment_status IS NULL
                   AND NOT subscribed_to_newsletter AND campaign_unsubscribed_at IS NOT NULL
                   AND email = 'avreg-gammal@test.invalid') THEN
    RAISE EXCEPTION 'old unsubscribed lead not cleared correctly';
  END IF;
  RAISE NOTICE 'OK 4: old unsubscribed lead keeps only email and unsubscribe';

  IF NOT EXISTS (SELECT 1 FROM public.campaign_leads WHERE id = 'd3710000-0000-4000-8000-000000000006' AND name = 'Avreg Ny') THEN
    RAISE EXCEPTION 'recently unsubscribed lead was cleared too early';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.campaign_leads WHERE id = 'd3710000-0000-4000-8000-000000000007'
                   AND name = 'Avreg Pren' AND subscribed_to_newsletter) THEN
    RAISE EXCEPTION 'campaign-unsubscribed lead with newsletter consent must not be cleared';
  END IF;
  RAISE NOTICE 'OK 4b: newsletter consent is kept on campaign unsubscribe';
  RAISE NOTICE 'OK 5: recently unsubscribed lead is not touched';

  IF EXISTS (SELECT 1 FROM public.sent_emails WHERE id = 'e3710000-0000-4000-8000-000000000001')
     OR NOT EXISTS (SELECT 1 FROM public.sent_emails WHERE id = 'e3710000-0000-4000-8000-000000000002') THEN
    RAISE EXCEPTION 'sent_emails was purged wrongly';
  END IF;
  RAISE NOTICE 'OK 6: email log older than 12 months deleted, newer kept';

  IF NOT EXISTS (SELECT 1 FROM public.inactivity_reminder_sent WHERE course_id = 'c3710000-0000-4000-8000-0000000000aa') THEN
    RAISE EXCEPTION 'inactivity_reminder_sent must not be purged (at most one reminder per user and course)';
  END IF;
  RAISE NOTICE 'OK 6b: inactivity_reminder_sent untouched';

  -- Idempotent: the second run changes nothing.
  r := public.purge_expired_data();
  IF (r->>'leads_deleted')::int <> 0 OR (r->>'leads_anonymized')::int <> 0 OR (r->>'sent_emails_deleted')::int <> 0 THEN
    RAISE EXCEPTION 'the second run changed data: %', r;
  END IF;
  RAISE NOTICE 'OK 7: idempotent';

  -- Setting: 6 months for leads, 3 for logs.
  INSERT INTO public.admin_settings (key, value) VALUES ('retention', '{"v":1,"leadsMonths":6,"logsMonths":3}');
  IF public._retention_months('leadsMonths', 24) <> 6 OR public._retention_months('logsMonths', 12) <> 3 THEN RAISE EXCEPTION 'setting was read wrongly'; END IF;
  r := public.purge_expired_data();
  IF EXISTS (SELECT 1 FROM public.campaign_leads WHERE id = 'd3710000-0000-4000-8000-000000000002') THEN RAISE EXCEPTION 'lead (23 months) remains despite 6 months'; END IF;
  IF EXISTS (SELECT 1 FROM public.sent_emails WHERE id = 'e3710000-0000-4000-8000-000000000002') THEN RAISE EXCEPTION 'email log (11 months) remains despite 3 months'; END IF;
  RAISE NOTICE 'OK 8: changed periods are used';

  -- Limits and broken values (the same as parseRetention in src/lib/retention.ts).
  UPDATE public.admin_settings SET value = '{"v":1,"leadsMonths":0,"logsMonths":999}' WHERE key = 'retention';
  IF public._retention_months('leadsMonths', 24) <> 1 OR public._retention_months('logsMonths', 12) <> 120 THEN RAISE EXCEPTION 'limits wrong'; END IF;
  UPDATE public.admin_settings SET value = '{"v":1,"leadsMonths":"6","logsMonths":2.5}' WHERE key = 'retention';
  IF public._retention_months('leadsMonths', 24) <> 24 OR public._retention_months('logsMonths', 12) <> 12 THEN RAISE EXCEPTION 'non-integer should give the default'; END IF;
  UPDATE public.admin_settings SET value = 'inte json' WHERE key = 'retention';
  IF public._retention_months('leadsMonths', 24) <> 24 THEN RAISE EXCEPTION 'broken JSON should give the default'; END IF;
  UPDATE public.admin_settings SET value = '{"v":2,"leadsMonths":6}' WHERE key = 'retention';
  IF public._retention_months('leadsMonths', 24) <> 24 THEN RAISE EXCEPTION 'unknown version should give the default'; END IF;
  UPDATE public.admin_settings SET value = '{"v":1,"leadsMonths":1e10,"logsMonths":-1e10}' WHERE key = 'retention';
  IF public._retention_months('leadsMonths', 24) <> 120 OR public._retention_months('logsMonths', 12) <> 1 THEN RAISE EXCEPTION 'a huge number should be clamped, not overflow'; END IF;
  RAISE NOTICE 'OK 9b: enormt tal klampas';
  RAISE NOTICE 'OK 9: limits, non-integer, broken JSON and unknown version';

  -- Privileges: only service_role.
  IF has_function_privilege('anon', 'public.purge_expired_data()', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.purge_expired_data()', 'EXECUTE')
     OR NOT has_function_privilege('service_role', 'public.purge_expired_data()', 'EXECUTE') THEN
    RAISE EXCEPTION 'wrong EXECUTE privileges on purge_expired_data';
  END IF;
  RAISE NOTICE 'OK 10: only service_role may run the purge';
END
$t$;

ROLLBACK;
