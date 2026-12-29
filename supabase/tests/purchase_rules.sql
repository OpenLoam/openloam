-- SQL test for migration 20261228110000 (cohorts, self-enrollment and event dates).
--   npm run test:db -- --container <container> purchase_rules
-- Everything happens in a transaction that is rolled back.
BEGIN;

INSERT INTO auth.users (id, email) SELECT ('a0000000-0000-4000-8000-00000000000' || n)::uuid, 'p' || n || '@test.invalid' FROM generate_series(1, 4) n;
INSERT INTO public.profiles (id, email) SELECT id, email FROM auth.users WHERE email LIKE 'p_@test.invalid' ON CONFLICT (id) DO NOTHING;
UPDATE public.profiles SET is_admin = true WHERE email = 'p1@test.invalid';       -- 1 admin
UPDATE public.profiles SET is_instructor = true WHERE email = 'p2@test.invalid';  -- 2 instructor of the hidden course
-- 3 participant in the hidden course, 4 nobody in particular

INSERT INTO public.courses (id, title, slug, is_published, is_free) VALUES
  ('c0000000-0000-4000-8000-000000000001', 'Open', 'rules-open', true, true),
  ('c0000000-0000-4000-8000-000000000002', 'Hidden', 'rules-hidden', false, true);
INSERT INTO public.course_instructors (course_id, user_id) VALUES ('c0000000-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000002');
INSERT INTO public.cohorts (id, course_id, name, start_date, is_default, enrollment_open) VALUES
  ('f0000000-0000-4000-8000-000000000001', 'c0000000-0000-4000-8000-000000000001', 'Open', current_date, true, true),
  ('f0000000-0000-4000-8000-000000000002', 'c0000000-0000-4000-8000-000000000001', 'Closed', current_date, false, false),
  ('f0000000-0000-4000-8000-000000000003', 'c0000000-0000-4000-8000-000000000002', 'Hidden', current_date, true, true);
INSERT INTO public.enrollments (user_id, course_id, cohort_id, payment_status) VALUES
  ('a0000000-0000-4000-8000-000000000003', 'c0000000-0000-4000-8000-000000000002', 'f0000000-0000-4000-8000-000000000003', 'free');

-- p_n: 0 = visitor, 9 = service_role, otherwise the person above. The result, or the error's code and hint.
CREATE FUNCTION pg_temp.run(p_n int, p_sql text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE r text; h text; ro text := CASE p_n WHEN 0 THEN 'anon' WHEN 9 THEN 'service_role' ELSE 'authenticated' END;
BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('role', ro, 'sub',
    CASE WHEN p_n BETWEEN 1 AND 8 THEN 'a0000000-0000-4000-8000-00000000000' || p_n END)::text, true);
  EXECUTE 'SET LOCAL ROLE ' || ro;
  BEGIN
    EXECUTE p_sql INTO r;
    RESET ROLE; RETURN coalesce(r, '');
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS h = PG_EXCEPTION_HINT;
    RESET ROLE; RETURN trim(SQLSTATE || ' ' || CASE WHEN SQLSTATE = 'P0001' THEN h ELSE '' END);
  END;
END $$;
CREATE FUNCTION pg_temp.expect(p_name text, p_got text, p_want text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF p_got IS DISTINCT FROM p_want THEN RAISE EXCEPTION 'FAIL %: got %, wanted %', p_name, p_got, p_want; END IF;
  RAISE NOTICE 'OK %', p_name;
END $$;

DO $$
DECLARE
  q text := $q$SELECT string_agg(name, ',' ORDER BY name) FROM public.cohorts WHERE id::text LIKE 'f0000000-0000-4000-8000-00000000000%'$q$;
  enroll text := $q$INSERT INTO public.enrollments (user_id, course_id, cohort_id%s) VALUES (auth.uid(), 'c0000000-0000-4000-8000-000000000001', 'f0000000-0000-4000-8000-00000000000%s'%s) RETURNING purchase_type$q$;
BEGIN
  -- 1. Who reads which cohorts
  PERFORM pg_temp.expect('1a a visitor sees published courses only', pg_temp.run(0, q), 'Closed,Open');
  PERFORM pg_temp.expect('1b so does someone signed in', pg_temp.run(4, q), 'Closed,Open');
  PERFORM pg_temp.expect('1c a participant also sees their own', pg_temp.run(3, q), 'Closed,Hidden,Open');
  PERFORM pg_temp.expect('1d and the course''s instructor', pg_temp.run(2, q), 'Closed,Hidden,Open');
  PERFORM pg_temp.expect('1e and admin', pg_temp.run(1, q), 'Closed,Hidden,Open');

  -- 2. Self-enrollment
  PERFORM pg_temp.expect('2a coaching is refused', pg_temp.run(4, format(enroll, ', purchase_type', 1, ', ''bundle''')), '42501');
  PERFORM pg_temp.expect('2b an older date is refused', pg_temp.run(4, format(enroll, ', enrolled_at', 1, ', now() - interval ''1 year''')), '42501');
  PERFORM pg_temp.expect('2c a payment is refused', pg_temp.run(4, format(enroll, ', stripe_session_id', 1, ', ''cs_x''')), '42501');
  PERFORM pg_temp.expect('2d a closed cohort is refused', pg_temp.run(4, format(enroll, '', 2, '')), '42501');
  PERFORM pg_temp.expect('2e an ordinary enrollment works', pg_temp.run(4, format(enroll, '', 1, '')), 'course');
END $$;

-- 3. Events: the first date is four weeks ago, at 00:30 in Stockholm (the day before in UTC).
INSERT INTO public.events (id, title, event_type, recurrence_rule, recurrence_count, start_time, is_published, price_type)
SELECT ('e0000000-0000-4000-8000-00000000000' || n)::uuid, 'E' || n, t, r, c,
       ((now() AT TIME ZONE 'Europe/Stockholm')::date + d + time '00:30') AT TIME ZONE 'Europe/Stockholm', true, 'free'
  FROM (VALUES (1, 'single', NULL, NULL::int, 5), (2, 'recurring', 'weekly', NULL, -28), (3, 'recurring', 'biweekly', NULL, -28),
               (4, 'recurring', 'monthly', NULL, -28), (5, 'recurring', 'weekly', 5, -28), (6, 'single', NULL, NULL, -1)) v(n, t, r, c, d);

DO $$
DECLARE
  c record; who int;
BEGIN
  FOR c IN SELECT * FROM (VALUES
    ('a single event, its day', 1, 5, ''), ('a single event, another day', 1, 6, 'P0001 event_date_invalid'), ('a single event that has been', 6, -1, 'P0001 event_ended'),
    ('weekly, today', 2, 0, ''), ('weekly, next week', 2, 7, ''), ('weekly, the day after', 2, 8, 'P0001 event_date_invalid'), ('weekly, last week', 2, -7, 'P0001 event_ended'),
    ('weekly, before the first', 2, -35, 'P0001 event_date_invalid'),
    ('every other week, in two', 3, 14, ''), ('every other week, in one', 3, 7, 'P0001 event_date_invalid'),
    ('monthly, in four weeks', 4, 28, ''), ('monthly, in two', 4, 14, 'P0001 event_date_invalid'),
    ('five times, the last', 5, 0, ''), ('five times, a sixth', 5, 7, 'P0001 event_ended')
  ) v(name, ev, day, want) LOOP
    FOREACH who IN ARRAY ARRAY[4, 9] LOOP -- the participant, and the checkout for someone else
      PERFORM pg_temp.expect(format('3 %s (%s)', c.name, who), pg_temp.run(who, format(
        $q$INSERT INTO public.event_signups (event_id, event_date, user_id) VALUES ('e0000000-0000-4000-8000-00000000000%s', (now() AT TIME ZONE 'Europe/Stockholm')::date + %s,
           'a0000000-0000-4000-8000-00000000000%s') RETURNING ''$q$, c.ev, c.day, CASE who WHEN 9 THEN 3 ELSE who END)), c.want);
    END LOOP;
  END LOOP;
  PERFORM pg_temp.expect('3 admin may add someone afterwards', pg_temp.run(1, $q$INSERT INTO public.event_signups (event_id, event_date, user_id)
    VALUES ('e0000000-0000-4000-8000-000000000006', current_date - 1, 'a0000000-0000-4000-8000-000000000002') RETURNING ''$q$), '');
  PERFORM pg_temp.expect('3 the helper is not open to users', pg_temp.run(4, $q$SELECT public.event_is_held_on(e, current_date) FROM public.events e LIMIT 1$q$), '42501');
END $$;

ROLLBACK;
