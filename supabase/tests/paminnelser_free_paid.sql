-- SQL test: reminder emails only to free/paid (migration 20261129130000).
-- Runs locally against `supabase start` (never against production):
--   docker exec -i supabase_db_<project_id> psql -U postgres -v ON_ERROR_STOP=1 -X < supabase/tests/paminnelser_free_paid.sql
-- Everything happens in a transaction that is rolled back. Every check prints "OK ..." (NOTICE)
-- or raises an error that stops the script.
--
-- Course X: module with a fixed unlock in ~24 h + lesson; enrollments 7 days old (inactivity).
-- Course R: module with a relative unlock (1 day after enrollment, enrollment now); enrollments just made.
-- Six participants, one per status. Only free and paid should be picked.

BEGIN;

INSERT INTO auth.users (id, email, instance_id, aud, role)
SELECT ('a1740000-0000-4000-8000-00000000000' || n)::uuid, 'p' || n || '@test.invalid',
       '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated'
FROM generate_series(1, 6) AS n;

INSERT INTO public.profiles (id, email)
SELECT id, email FROM auth.users WHERE email LIKE 'p_@test.invalid'
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.courses (id, title, slug, is_published, is_free) VALUES
  ('c1740000-0000-4000-8000-00000000000a', 'Kurs X', 'test-174-x', true, false),
  ('c1740000-0000-4000-8000-00000000000b', 'Kurs R', 'test-174-r', true, false);
INSERT INTO public.cohorts (id, course_id, name, start_date, is_default, drip_base) VALUES
  ('f1740000-0000-4000-8000-00000000000a', 'c1740000-0000-4000-8000-00000000000a', 'Standard X', current_date, true, 'enrolled_at'),
  ('f1740000-0000-4000-8000-00000000000b', 'c1740000-0000-4000-8000-00000000000b', 'Standard R', current_date, true, 'enrolled_at');
INSERT INTO public.modules (id, course_id, title, available_from, send_reminder_email) VALUES
  ('d1740000-0000-4000-8000-00000000000a', 'c1740000-0000-4000-8000-00000000000a', 'Modul X', now() + interval '24 hours', true);
INSERT INTO public.modules (id, course_id, title, available_after_days, send_reminder_email) VALUES
  ('d1740000-0000-4000-8000-00000000000b', 'c1740000-0000-4000-8000-00000000000b', 'Modul R', 1, true);
INSERT INTO public.lessons (id, module_id, title) VALUES
  ('e1740000-0000-4000-8000-00000000000a', 'd1740000-0000-4000-8000-00000000000a', 'Lektion X'),
  ('e1740000-0000-4000-8000-00000000000b', 'd1740000-0000-4000-8000-00000000000b', 'Lektion R');

-- User n has the status in order: free, paid, pending, failed, refunded, removed
INSERT INTO public.enrollments (user_id, course_id, cohort_id, payment_status, enrolled_at, removed_at, status_before_removal)
SELECT ('a1740000-0000-4000-8000-00000000000' || n)::uuid, c.course_id, c.cohort_id,
       (ARRAY['free','paid','pending','failed','refunded','removed'])[n], c.enrolled_at,
       CASE WHEN n = 6 THEN now() END, CASE WHEN n = 6 THEN 'paid' END
FROM generate_series(1, 6) AS n,
  (VALUES
    ('c1740000-0000-4000-8000-00000000000a'::uuid, 'f1740000-0000-4000-8000-00000000000a'::uuid, now() - interval '7 days'),
    ('c1740000-0000-4000-8000-00000000000b'::uuid, 'f1740000-0000-4000-8000-00000000000b'::uuid, now())
  ) AS c(course_id, cohort_id, enrolled_at);

DO $$
DECLARE
  v_expected uuid[] := ARRAY['a1740000-0000-4000-8000-000000000001', 'a1740000-0000-4000-8000-000000000002']::uuid[];
  v_got uuid[];
BEGIN
  SELECT array_agg(user_id ORDER BY user_id) INTO v_got
  FROM public.get_drip_reminder_fixed() WHERE module_id = 'd1740000-0000-4000-8000-00000000000a';
  IF v_got IS DISTINCT FROM v_expected THEN
    RAISE EXCEPTION '1 get_drip_reminder_fixed picks %, expected free+paid', v_got;
  END IF;
  RAISE NOTICE 'OK 1 fixed drip: only free and paid';

  SELECT array_agg(user_id ORDER BY user_id) INTO v_got
  FROM public.get_drip_reminder_relative() WHERE module_id = 'd1740000-0000-4000-8000-00000000000b';
  IF v_got IS DISTINCT FROM v_expected THEN
    RAISE EXCEPTION '2 get_drip_reminder_relative picks %, expected free+paid', v_got;
  END IF;
  RAISE NOTICE 'OK 2 relative drip: only free and paid';

  SELECT array_agg(user_id ORDER BY user_id) INTO v_got
  FROM public.get_inactivity_reminders() WHERE course_id = 'c1740000-0000-4000-8000-00000000000a';
  IF v_got IS DISTINCT FROM v_expected THEN
    RAISE EXCEPTION '3 get_inactivity_reminders picks %, expected free+paid', v_got;
  END IF;
  RAISE NOTICE 'OK 3 inactivity: only free and paid';

  -- Grants: only service_role (cron/edge functions) may run them
  IF has_function_privilege('anon', 'public.get_drip_reminder_fixed()', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.get_drip_reminder_relative()', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.get_inactivity_reminders()', 'EXECUTE') THEN
    RAISE EXCEPTION '4 anon/authenticated have execute on the reminder functions';
  END IF;
  RAISE NOTICE 'OK 4 grants';
END $$;

ROLLBACK;
