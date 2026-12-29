-- SQL test for fees created afterwards when a paying instructor is added (migrations 20261212140000
-- and 20261213100000: several payers per course, each pays the full fee).
-- Run locally against `supabase start` (never against production):
--   docker exec -i supabase_db_<project_id> psql -U postgres -v ON_ERROR_STOP=1 -X < supabase/tests/instructor_fee_backfill.sql
-- Everything runs in one transaction that is rolled back. Each check prints "OK ..." (NOTICE)
-- or raises an error that stops the script.
--
-- People: admin (01), instructor A (02, linked to the course), instructor B (03, linked later),
-- participants 11–16.

BEGIN;

INSERT INTO auth.users (id, email, instance_id, aud, role)
SELECT ('b3000000-0000-4000-8000-0000000000' || n)::uuid, 'u' || n || '@backfill.invalid',
       '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated'
  FROM unnest(ARRAY['01','02','03','11','12','13','14','15','16']) AS n;

INSERT INTO public.profiles (id, email)
SELECT id, email FROM auth.users WHERE email LIKE '%@backfill.invalid'
ON CONFLICT (id) DO NOTHING;

UPDATE public.profiles SET is_admin = true      WHERE id = 'b3000000-0000-4000-8000-000000000001';
UPDATE public.profiles SET is_instructor = true WHERE id IN ('b3000000-0000-4000-8000-000000000002', 'b3000000-0000-4000-8000-000000000003');

INSERT INTO public.courses (id, title, slug, is_published, is_free) VALUES
  ('c3000000-0000-4000-8000-00000000000a', 'Backfill', 'test-fee-backfill', true, true);
INSERT INTO public.cohorts (id, course_id, name, start_date, is_default) VALUES
  ('f3000000-0000-4000-8000-00000000000a', 'c3000000-0000-4000-8000-00000000000a', 'Cohort', current_date, true);
-- Instructor A was linked a week ago.
INSERT INTO public.course_instructors (course_id, user_id, created_at) VALUES
  ('c3000000-0000-4000-8000-00000000000a', 'b3000000-0000-4000-8000-000000000002', now() - interval '7 days');

CREATE FUNCTION pg_temp.as_user(p_uid uuid, p_sql text) RETURNS text
LANGUAGE plpgsql AS $$
DECLARE n int;
BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  BEGIN
    EXECUTE p_sql;
    GET DIAGNOSTICS n = ROW_COUNT;
    RESET ROLE;
    PERFORM set_config('request.jwt.claims', '', true);
    RETURN 'n=' || n;
  EXCEPTION WHEN OTHERS THEN
    RESET ROLE;
    PERFORM set_config('request.jwt.claims', '', true);
    RETURN 'error ' || SQLSTATE || ': ' || SQLERRM;
  END;
END $$;
GRANT ALL ON FUNCTION pg_temp.as_user(uuid, text) TO PUBLIC;

CREATE FUNCTION pg_temp.check(p_ok boolean, p_label text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  IF p_ok IS NOT TRUE THEN RAISE EXCEPTION 'FAILED: %', p_label; END IF;
  RAISE NOTICE 'OK %', p_label;
END $$;

CREATE FUNCTION pg_temp.enroll(p_user text, p_status text, p_ago interval) RETURNS uuid
LANGUAGE plpgsql AS $$
DECLARE v uuid;
BEGIN
  INSERT INTO public.enrollments (user_id, course_id, cohort_id, payment_status, enrolled_at)
  VALUES (('b3000000-0000-4000-8000-0000000000' || p_user)::uuid,
          'c3000000-0000-4000-8000-00000000000a', 'f3000000-0000-4000-8000-00000000000a',
          p_status, now() - p_ago)
  RETURNING id INTO v;
  RETURN v;
END $$;

CREATE FUNCTION pg_temp.fee_of(p_user text) RETURNS SETOF public.instructor_fees
LANGUAGE sql AS $$
  SELECT * FROM public.instructor_fees WHERE user_id = ('b3000000-0000-4000-8000-0000000000' || p_user)::uuid
$$;

CREATE FUNCTION pg_temp.add_payer(p_instr text) RETURNS text
LANGUAGE sql AS $$
  SELECT pg_temp.as_user('b3000000-0000-4000-8000-000000000001',
    format('INSERT INTO public.course_billed_instructors (course_id, user_id) VALUES (%L, %L)',
           'c3000000-0000-4000-8000-00000000000a', 'b3000000-0000-4000-8000-0000000000' || p_instr))
$$;

CREATE FUNCTION pg_temp.remove_payer(p_instr text) RETURNS text
LANGUAGE sql AS $$
  SELECT pg_temp.as_user('b3000000-0000-4000-8000-000000000001',
    format('DELETE FROM public.course_billed_instructors WHERE course_id = %L AND user_id = %L',
           'c3000000-0000-4000-8000-00000000000a', 'b3000000-0000-4000-8000-0000000000' || p_instr))
$$;

CREATE FUNCTION pg_temp.fees_for(p_user text, p_instr text) RETURNS bigint
LANGUAGE sql AS $$
  SELECT count(*) FROM public.instructor_fees
   WHERE user_id = ('b3000000-0000-4000-8000-0000000000' || p_user)::uuid
     AND instructor_id = ('b3000000-0000-4000-8000-0000000000' || p_instr)::uuid
$$;

DELETE FROM public.admin_settings WHERE key = 'instructor_billing';
INSERT INTO public.admin_settings (key, value)
VALUES ('instructor_billing', '{"v":1,"enabled":false,"feeCents":1000,"currency":"SEK","creditDays":14}');

-- Enrolled while no instructor was billed (so no fee yet).
SELECT pg_temp.enroll('11', 'free', interval '1 day');      -- after A was linked
SELECT pg_temp.enroll('12', 'paid', interval '2 days');     -- after A was linked
SELECT pg_temp.enroll('13', 'free', interval '30 days');    -- before A was linked
SELECT pg_temp.enroll('14', 'pending', interval '1 day');   -- not active
SELECT pg_temp.enroll('15', 'refunded', interval '1 day');  -- not active
SELECT pg_temp.check((SELECT count(*) FROM public.instructor_fees WHERE course_id = 'c3000000-0000-4000-8000-00000000000a') = 0,
  '0 no fees before an instructor is billed');

-- ── 1. Billing off ⇒ nothing afterwards either ───────────────────────────────
SELECT pg_temp.check(pg_temp.add_payer('02') = 'n=1', '1a admin adds instructor A as payer');
SELECT pg_temp.check((SELECT count(*) FROM public.instructor_fees WHERE course_id = 'c3000000-0000-4000-8000-00000000000a') = 0,
  '1b billing off ⇒ no backfill');
SELECT pg_temp.check(pg_temp.remove_payer('02') = 'n=1', '1c admin removes the payer');

-- ── 2. Billing on ⇒ active enrollments since the link get a fee ──────────────
UPDATE public.admin_settings SET value = '{"v":1,"enabled":true,"feeCents":1000,"currency":"SEK","creditDays":14}'
 WHERE key = 'instructor_billing';
SELECT pg_temp.check(pg_temp.add_payer('02') = 'n=1', '2a admin adds instructor A again');
SELECT pg_temp.check((SELECT f.status = 'pending' AND f.amount_cents = 1000 AND f.currency = 'SEK'
                        AND f.instructor_id = 'b3000000-0000-4000-8000-000000000002'
                        AND f.created_at = now() FROM pg_temp.fee_of('11') f),
  '2b free enrollment after the link ⇒ pending fee, credit period starts now');
SELECT pg_temp.check((SELECT count(*) FROM pg_temp.fee_of('12')) = 1, '2c paid enrollment ⇒ fee');
SELECT pg_temp.check((SELECT count(*) FROM pg_temp.fee_of('13')) = 0, '2d enrolled before the link ⇒ no fee');
SELECT pg_temp.check((SELECT count(*) FROM pg_temp.fee_of('14')) = 0, '2e pending checkout ⇒ no fee');
SELECT pg_temp.check((SELECT count(*) FROM pg_temp.fee_of('15')) = 0, '2f refunded ⇒ no fee');

-- ── 3. A second payer linked now: no fees for older enrollments, A untouched ─
UPDATE public.instructor_fees SET status = 'credited', credited_at = now()
 WHERE user_id = 'b3000000-0000-4000-8000-000000000012';
INSERT INTO public.course_instructors (course_id, user_id) VALUES
  ('c3000000-0000-4000-8000-00000000000a', 'b3000000-0000-4000-8000-000000000003');
SELECT pg_temp.check(pg_temp.add_payer('03') = 'n=1', '3a admin adds instructor B as a second payer');
SELECT pg_temp.check(pg_temp.fees_for('11', '02') = 1 AND pg_temp.fees_for('11', '03') = 0,
  '3b A keeps the fee; B gets none (B was linked now, the enrollments are older)');
SELECT pg_temp.check((SELECT status = 'credited' FROM pg_temp.fee_of('12')), '3c credited fee unchanged');
SELECT pg_temp.check((SELECT count(*) FROM public.instructor_fees WHERE course_id = 'c3000000-0000-4000-8000-00000000000a') = 2,
  '3d still two fees');

-- ── 4. Two payers ⇒ a full fee each for a new enrollment ─────────────────────
UPDATE public.profiles SET instructor_fee_cents = 500 WHERE id = 'b3000000-0000-4000-8000-000000000003';
SELECT pg_temp.enroll('16', 'free', interval '0');
SELECT pg_temp.check(
  (SELECT amount_cents FROM public.instructor_fees WHERE user_id = 'b3000000-0000-4000-8000-000000000016'
      AND instructor_id = 'b3000000-0000-4000-8000-000000000002') = 1000
  AND (SELECT amount_cents FROM public.instructor_fees WHERE user_id = 'b3000000-0000-4000-8000-000000000016'
      AND instructor_id = 'b3000000-0000-4000-8000-000000000003') = 500,
  '4a new enrollment ⇒ one fee per payer, each at their own price');
UPDATE public.enrollments SET payment_status = 'refunded'
 WHERE user_id = 'b3000000-0000-4000-8000-000000000016' AND course_id = 'c3000000-0000-4000-8000-00000000000a';
SELECT pg_temp.check((SELECT count(*) FROM pg_temp.fee_of('16') WHERE status = 'credited') = 2,
  '4b refunded within the credit period ⇒ both fees credited');
UPDATE public.enrollments SET payment_status = 'free'
 WHERE user_id = 'b3000000-0000-4000-8000-000000000016' AND course_id = 'c3000000-0000-4000-8000-00000000000a';
SELECT pg_temp.check((SELECT count(*) FROM pg_temp.fee_of('16') WHERE status = 'pending') = 2,
  '4c active again ⇒ the same two fees pending again, no new ones');

-- ── 5. Backfill per instructor: an existing fee for A does not block B ───────
SELECT pg_temp.check(pg_temp.remove_payer('03') = 'n=1', '5a remove B');
UPDATE public.course_instructors SET created_at = now() - interval '7 days'
 WHERE course_id = 'c3000000-0000-4000-8000-00000000000a' AND user_id = 'b3000000-0000-4000-8000-000000000003';
SELECT pg_temp.check(pg_temp.add_payer('03') = 'n=1', '5b add B again (now linked a week ago)');
SELECT pg_temp.check(pg_temp.fees_for('11', '03') = 1 AND pg_temp.fees_for('11', '02') = 1,
  '5c enrollment 11 now has a fee for both A and B');
SELECT pg_temp.check(pg_temp.fees_for('16', '03') = 1, '5d no duplicate for an enrollment B already pays for');
SELECT pg_temp.check(pg_temp.add_payer('03') LIKE 'error 23505%', '5e the same payer twice ⇒ refused');

-- ── 6. Fee 0 ⇒ nothing ───────────────────────────────────────────────────────
SELECT pg_temp.remove_payer('02');
DELETE FROM public.instructor_fees WHERE instructor_id = 'b3000000-0000-4000-8000-000000000002';
UPDATE public.profiles SET instructor_fee_cents = 0 WHERE id = 'b3000000-0000-4000-8000-000000000002';
SELECT pg_temp.check(pg_temp.add_payer('02') = 'n=1', '6a re-add A with own fee 0');
SELECT pg_temp.check((SELECT count(*) FROM public.instructor_fees WHERE instructor_id = 'b3000000-0000-4000-8000-000000000002') = 0,
  '6b own fee 0 ⇒ no backfill');

-- ── 7. Payers must be linked; unlinking removes the payer ────────────────────
SELECT pg_temp.check(
  pg_temp.as_user('b3000000-0000-4000-8000-000000000001',
    $$INSERT INTO public.course_billed_instructors (course_id, user_id)
      VALUES ('c3000000-0000-4000-8000-00000000000a', 'b3000000-0000-4000-8000-000000000011')$$)
  LIKE 'error 23503%', '7a a person not linked to the course cannot pay for it');
DELETE FROM public.course_instructors
 WHERE course_id = 'c3000000-0000-4000-8000-00000000000a' AND user_id = 'b3000000-0000-4000-8000-000000000002';
SELECT pg_temp.check((SELECT count(*) FROM public.course_billed_instructors
                       WHERE course_id = 'c3000000-0000-4000-8000-00000000000a'
                         AND user_id = 'b3000000-0000-4000-8000-000000000002') = 0,
  '7b unlinked ⇒ no longer a payer');
SELECT pg_temp.check((SELECT count(*) FROM public.course_billed_instructors
                       WHERE course_id = 'c3000000-0000-4000-8000-00000000000a') = 1,
  '7c the other payer remains');

ROLLBACK;
