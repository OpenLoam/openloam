-- SQL test for freebie enrollment in a cohort with seats left (migration 20261211140000).
-- Runs locally against `supabase start` (never against production):
--   docker exec -i supabase_db_<project_id> psql -U postgres -v ON_ERROR_STOP=1 -X < supabase/tests/freebie_omgang_plats.sql
-- Everything happens in a transaction that is rolled back. Every check prints "OK ..."
-- (NOTICE) or raises an error that stops the script.

BEGIN;

INSERT INTO auth.users (id, email, instance_id, aud, role)
SELECT ('b0000000-0000-4000-8000-0000000000' || lpad(n::text, 2, '0'))::uuid,
       'fb' || n || '@test.invalid', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated'
FROM generate_series(1, 9) AS n;
INSERT INTO public.profiles (id, email)
SELECT id, email FROM auth.users WHERE email LIKE 'fb%@test.invalid'
ON CONFLICT (id) DO NOTHING;

-- Course K: default cohort D (max 1, full), open O1 (earliest, max 1, full from a live reservation),
-- closed C (no cap, must never be picked), open O2 (later, no cap), self-paced S (no date).
-- Course K2: only a full default cohort. Course K3: no cohorts.
-- Course K4: default cohort with a seat + an earlier open cohort (the default wins).
-- Course K5: full dated cohort + self-paced cohort without a cap.
INSERT INTO public.courses (id, title, slug, is_published, is_free) VALUES
  ('c1000000-0000-4000-8000-000000000001', 'K',  'test-fb-k',  true, true),
  ('c1000000-0000-4000-8000-000000000002', 'K2', 'test-fb-k2', true, true),
  ('c1000000-0000-4000-8000-000000000003', 'K3', 'test-fb-k3', true, true),
  ('c1000000-0000-4000-8000-000000000004', 'K4', 'test-fb-k4', true, true),
  ('c1000000-0000-4000-8000-000000000005', 'K5', 'test-fb-k5', true, true);

INSERT INTO public.cohorts (id, course_id, name, start_date, is_default, enrollment_open, max_participants) VALUES
  ('d1000000-0000-4000-8000-00000000000d', 'c1000000-0000-4000-8000-000000000001', 'D',  current_date,      true,  false, 1),
  ('d1000000-0000-4000-8000-000000000001', 'c1000000-0000-4000-8000-000000000001', 'O1', current_date + 1,  false, true,  1),
  ('d1000000-0000-4000-8000-00000000000c', 'c1000000-0000-4000-8000-000000000001', 'C',  current_date,      false, false, NULL),
  ('d1000000-0000-4000-8000-000000000002', 'c1000000-0000-4000-8000-000000000001', 'O2', current_date + 10, false, true,  NULL),
  ('d2000000-0000-4000-8000-00000000000d', 'c1000000-0000-4000-8000-000000000002', 'D2', current_date,      true,  true,  1),
  ('d4000000-0000-4000-8000-00000000000d', 'c1000000-0000-4000-8000-000000000004', 'D4', current_date + 5,  true,  true,  3),
  ('d4000000-0000-4000-8000-000000000001', 'c1000000-0000-4000-8000-000000000004', 'O4', current_date,      false, true,  NULL),
  ('d5000000-0000-4000-8000-000000000001', 'c1000000-0000-4000-8000-000000000005', 'O5', current_date,      false, true,  1);
INSERT INTO public.cohorts (id, course_id, name, start_date, is_default, enrollment_open, max_participants, self_paced, drip_base) VALUES
  ('d1000000-0000-4000-8000-00000000005e', 'c1000000-0000-4000-8000-000000000001', '',  NULL, false, true, NULL, true, 'enrolled_at'),
  ('d5000000-0000-4000-8000-00000000005e', 'c1000000-0000-4000-8000-000000000005', '',  NULL, false, true, NULL, true, 'enrolled_at');

INSERT INTO public.enrollments (user_id, course_id, cohort_id, payment_status, seat_reserved_until) VALUES
  ('b0000000-0000-4000-8000-000000000001', 'c1000000-0000-4000-8000-000000000001', 'd1000000-0000-4000-8000-00000000000d', 'free',    NULL),
  ('b0000000-0000-4000-8000-000000000002', 'c1000000-0000-4000-8000-000000000001', 'd1000000-0000-4000-8000-000000000001', 'pending', now() + interval '30 minutes'),
  ('b0000000-0000-4000-8000-000000000001', 'c1000000-0000-4000-8000-000000000002', 'd2000000-0000-4000-8000-00000000000d', 'paid',    NULL),
  ('b0000000-0000-4000-8000-000000000001', 'c1000000-0000-4000-8000-000000000005', 'd5000000-0000-4000-8000-000000000001', 'free',    NULL);

CREATE FUNCTION pg_temp.check(p_ok boolean, p_label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF NOT coalesce(p_ok, false) THEN RAISE EXCEPTION 'FAIL: %', p_label; END IF;
  RAISE NOTICE 'OK %', p_label;
END $$;

-- 1. Full default cohort and full O1 are skipped, closed C is never picked: O2 (dated before self-paced)
SELECT pg_temp.check(
  (SELECT result = 'enrolled' AND enrolled_cohort_id = 'd1000000-0000-4000-8000-000000000002'
     FROM public.enroll_campaign_freebie('b0000000-0000-4000-8000-000000000003', 'c1000000-0000-4000-8000-000000000001')),
  '1 picks the first cohort with a seat (O2)');
SELECT pg_temp.check(
  (SELECT payment_status = 'free' AND cohort_id = 'd1000000-0000-4000-8000-000000000002'
     FROM public.enrollments
    WHERE user_id = 'b0000000-0000-4000-8000-000000000003' AND course_id = 'c1000000-0000-4000-8000-000000000001'),
  '1b the enrollment is free in O2');

-- 2. The second call touches nothing
SELECT pg_temp.check(
  (SELECT result = 'already_enrolled' AND enrolled_cohort_id IS NULL
     FROM public.enroll_campaign_freebie('b0000000-0000-4000-8000-000000000003', 'c1000000-0000-4000-8000-000000000001')),
  '2 existing enrollment gives already_enrolled');

-- 3. A paid enrollment in a full cohort is never changed
SELECT pg_temp.check(
  (SELECT result = 'already_enrolled'
     FROM public.enroll_campaign_freebie('b0000000-0000-4000-8000-000000000001', 'c1000000-0000-4000-8000-000000000002')),
  '3 paid enrollment gives already_enrolled');
SELECT pg_temp.check(
  (SELECT payment_status = 'paid' FROM public.enrollments
    WHERE user_id = 'b0000000-0000-4000-8000-000000000001' AND course_id = 'c1000000-0000-4000-8000-000000000002'),
  '3b paid enrollment untouched');

-- 4. A removed enrollment is not revived
UPDATE public.enrollments SET payment_status = 'removed', status_before_removal = 'free', removed_at = now()
 WHERE user_id = 'b0000000-0000-4000-8000-000000000003' AND course_id = 'c1000000-0000-4000-8000-000000000001';
SELECT pg_temp.check(
  (SELECT result = 'already_enrolled'
     FROM public.enroll_campaign_freebie('b0000000-0000-4000-8000-000000000003', 'c1000000-0000-4000-8000-000000000001')),
  '4 removed enrollment gives already_enrolled');
SELECT pg_temp.check(
  (SELECT payment_status = 'removed' FROM public.enrollments
    WHERE user_id = 'b0000000-0000-4000-8000-000000000003' AND course_id = 'c1000000-0000-4000-8000-000000000001'),
  '4b removed enrollment untouched');

-- 5. All cohorts full: cohort_full and no row
SELECT pg_temp.check(
  (SELECT result = 'cohort_full' AND enrolled_cohort_id IS NULL
     FROM public.enroll_campaign_freebie('b0000000-0000-4000-8000-000000000004', 'c1000000-0000-4000-8000-000000000002')),
  '5 full course gives cohort_full');
SELECT pg_temp.check(
  NOT EXISTS (SELECT 1 FROM public.enrollments
               WHERE user_id = 'b0000000-0000-4000-8000-000000000004' AND course_id = 'c1000000-0000-4000-8000-000000000002'),
  '5b no enrollment created');

-- 6. No cohorts: no_cohort
SELECT pg_temp.check(
  (SELECT result = 'no_cohort'
     FROM public.enroll_campaign_freebie('b0000000-0000-4000-8000-000000000004', 'c1000000-0000-4000-8000-000000000003')),
  '6 course without a cohort gives no_cohort');

-- 7. A default cohort with a seat goes before an earlier open cohort
SELECT pg_temp.check(
  (SELECT result = 'enrolled' AND enrolled_cohort_id = 'd4000000-0000-4000-8000-00000000000d'
     FROM public.enroll_campaign_freebie('b0000000-0000-4000-8000-000000000004', 'c1000000-0000-4000-8000-000000000004')),
  '7 the default cohort first when it has a seat');

-- 8. Full dated cohort: the self-paced cohort (without a start date) is picked
SELECT pg_temp.check(
  (SELECT result = 'enrolled' AND enrolled_cohort_id = 'd5000000-0000-4000-8000-00000000005e'
     FROM public.enroll_campaign_freebie('b0000000-0000-4000-8000-000000000005', 'c1000000-0000-4000-8000-000000000005')),
  '8 the self-paced cohort takes over when the dated one is full');

-- 9. An expired reservation takes no seat: O1 becomes free
UPDATE public.enrollments SET seat_reserved_until = now() - interval '1 minute'
 WHERE user_id = 'b0000000-0000-4000-8000-000000000002' AND course_id = 'c1000000-0000-4000-8000-000000000001';
SELECT pg_temp.check(
  (SELECT result = 'enrolled' AND enrolled_cohort_id = 'd1000000-0000-4000-8000-000000000001'
     FROM public.enroll_campaign_freebie('b0000000-0000-4000-8000-000000000006', 'c1000000-0000-4000-8000-000000000001')),
  '9 an expired reservation is not counted');

-- 10. Permission: only service_role
SELECT pg_temp.check(
  NOT has_function_privilege('anon', 'public.enroll_campaign_freebie(uuid, uuid)', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'public.enroll_campaign_freebie(uuid, uuid)', 'EXECUTE')
  AND has_function_privilege('service_role', 'public.enroll_campaign_freebie(uuid, uuid)', 'EXECUTE'),
  '10 only service_role may run the function');

-- 11. The column only takes known values
INSERT INTO public.campaigns (id, name, slug, title, starts_at, ends_at)
VALUES ('e1000000-0000-4000-8000-000000000001', 'FB-test', 'test-fb', 'FB-test', now(), now() + interval '1 day');
INSERT INTO public.campaign_leads (campaign_id, email, freebie_enrollment_status)
VALUES ('e1000000-0000-4000-8000-000000000001', 'ok@test.invalid', 'cohort_full');
SELECT pg_temp.check(true, '11 a known value (cohort_full) is saved');
DO $$
BEGIN
  INSERT INTO public.campaign_leads (campaign_id, email, freebie_enrollment_status)
  VALUES ('e1000000-0000-4000-8000-000000000001', 'x@test.invalid', 'paid');
  RAISE EXCEPTION 'FAIL: 11b an unknown value was accepted';
EXCEPTION WHEN check_violation THEN
  RAISE NOTICE 'OK 11b an unknown freebie_enrollment_status is denied';
END $$;

ROLLBACK;
