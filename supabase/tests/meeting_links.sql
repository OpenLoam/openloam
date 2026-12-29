-- SQL test for the meeting and booking links (migrations 20261225120000 and 20261225120100).
-- Runs locally against `supabase start` (never against production):
--   docker exec -i supabase_db_<project_id> psql -U postgres -v ON_ERROR_STOP=1 -X < supabase/tests/meeting_links.sql
-- Everything is rolled back. Every check prints "OK ..." or raises an error.

BEGIN;

CREATE FUNCTION pg_temp.expect(label text, got text, want text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF got IS DISTINCT FROM want THEN RAISE EXCEPTION 'FAIL %: got "%", expected "%"', label, got, want; END IF;
  RAISE NOTICE 'OK %', label;
END $$;

/* Runs a query that returns one text, as the user (NULL = visitor). An error gives its code. */
CREATE FUNCTION pg_temp.as_user(p_user uuid, p_sql text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v text;
BEGIN
  PERFORM set_config('request.jwt.claims', CASE WHEN p_user IS NULL THEN '{"role":"anon"}'
    ELSE json_build_object('sub', p_user, 'role', 'authenticated')::text END, true);
  EXECUTE format('SET LOCAL ROLE %s', CASE WHEN p_user IS NULL THEN 'anon' ELSE 'authenticated' END);
  BEGIN
    EXECUTE p_sql INTO v;
  EXCEPTION WHEN OTHERS THEN v := 'error ' || SQLSTATE;
  END;
  RESET ROLE;
  RETURN v;
END $$;

/* The links the user gets, as "id-ending:url" in order. */
CREATE FUNCTION pg_temp.links(p_user uuid, p_kind text) RETURNS text LANGUAGE sql AS $$
  SELECT coalesce(pg_temp.as_user(p_user, format(
    'SELECT string_agg(right(item_id::text, 1) || '':'' || coalesce(url, ''-'') || coalesce(''+'' || company_url, ''''), '' '' ORDER BY item_id) FROM public.get_meeting_links(%L)', p_kind)), '')
$$;

INSERT INTO auth.users (id, email) SELECT ('a0000000-0000-4000-8000-00000000000' || n)::uuid, 'u' || n || '@test.invalid' FROM generate_series(1, 5) n;
INSERT INTO public.profiles (id, email) SELECT ('a0000000-0000-4000-8000-00000000000' || n)::uuid, 'u' || n || '@test.invalid' FROM generate_series(1, 5) n ON CONFLICT (id) DO NOTHING;
-- 1 = buyer, 2 = has not paid, 3 = instructor of course 1, 4 = admin, 5 = refunded/old
SET LOCAL session_replication_role = replica;
UPDATE public.profiles SET is_admin = true WHERE id = 'a0000000-0000-4000-8000-000000000004';
UPDATE public.profiles SET is_instructor = true WHERE id = 'a0000000-0000-4000-8000-000000000003';
DELETE FROM public.events; DELETE FROM public.services; DELETE FROM public.course_instructors; DELETE FROM public.courses;

INSERT INTO public.events (id, title, start_time, price_type, price_cents, is_published, location_url) VALUES
  ('e0000000-0000-4000-8000-000000000001', 'Paid', now() + interval '3 days', 'paid', 10000, true, 'paid-room'),
  ('e0000000-0000-4000-8000-000000000002', 'Free', now() + interval '3 days', 'free', NULL, true, 'free-room');
INSERT INTO public.event_signups (event_id, user_id, event_date, payment_status) VALUES
  ('e0000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001', current_date + 3, 'paid'),
  ('e0000000-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000001', current_date + 3, 'paid'),
  ('e0000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000002', current_date + 3, 'pending'),
  ('e0000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000005', current_date + 3, 'refunded'),
  ('e0000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000005', current_date - 7, 'paid');

INSERT INTO public.services (id, title, slug, price_cents, price_company_cents, is_published, booking_url, cal_link_company) VALUES
  ('b0000000-0000-4000-8000-000000000001', 'Paid', 't-paid', 10000, NULL, true, 'paid-cal', 'company-cal'),
  ('b0000000-0000-4000-8000-000000000002', 'Free', 't-free', NULL, NULL, true, 'free-cal', NULL),
  ('b0000000-0000-4000-8000-000000000003', 'Free draft', 't-draft', 0, NULL, false, 'draft-cal', NULL),
  ('b0000000-0000-4000-8000-000000000004', 'Company price only', 't-company', NULL, 20000, true, 'only-company-cal', NULL);
INSERT INTO public.service_purchases (user_id, service_id, payment_status) VALUES
  ('a0000000-0000-4000-8000-000000000001', 'b0000000-0000-4000-8000-000000000001', 'paid'),
  ('a0000000-0000-4000-8000-000000000002', 'b0000000-0000-4000-8000-000000000001', 'pending'),
  ('a0000000-0000-4000-8000-000000000005', 'b0000000-0000-4000-8000-000000000001', 'refunded');
INSERT INTO public.service_purchases (user_id, service_id, payment_status, invoice_company_name, invoice_org_nr, invoice_address, invoice_email,
  invoice_country, net_amount_cents, tax_rate, tax_amount_cents, tax_name) VALUES
  ('a0000000-0000-4000-8000-000000000003', 'b0000000-0000-4000-8000-000000000004', 'invoiced', 'Test AB', '556677-8899', 'Street 1', 'e@test.invalid', 'SE', 20000, 25, 5000, 'VAT');

INSERT INTO public.courses (id, title, slug, is_free, is_published, price_cents, coaching_price_cents, coaching_cal_url) VALUES
  ('c0000000-0000-4000-8000-000000000001', 'One', 't-one', false, true, 10000, 30000, 'coach-1'),
  ('c0000000-0000-4000-8000-000000000002', 'Two', 't-two', false, true, 10000, 30000, 'coach-2');
INSERT INTO public.course_instructors (course_id, user_id) VALUES ('c0000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000003');
INSERT INTO public.cohorts (id, course_id, name, start_date) VALUES
  ('f0000000-0000-4000-8000-000000000001', 'c0000000-0000-4000-8000-000000000001', 'g1', current_date),
  ('f0000000-0000-4000-8000-000000000002', 'c0000000-0000-4000-8000-000000000002', 'g2', current_date);
INSERT INTO public.enrollments (user_id, course_id, cohort_id, payment_status, purchase_type) VALUES
  ('a0000000-0000-4000-8000-000000000001', 'c0000000-0000-4000-8000-000000000001', 'f0000000-0000-4000-8000-000000000001', 'paid', 'bundle'),
  ('a0000000-0000-4000-8000-000000000001', 'c0000000-0000-4000-8000-000000000002', 'f0000000-0000-4000-8000-000000000002', 'paid', 'course'),
  ('a0000000-0000-4000-8000-000000000002', 'c0000000-0000-4000-8000-000000000001', 'f0000000-0000-4000-8000-000000000001', 'pending', 'bundle');
INSERT INTO public.enrollments (user_id, course_id, cohort_id, payment_status, purchase_type, removed_at, status_before_removal) VALUES
  ('a0000000-0000-4000-8000-000000000005', 'c0000000-0000-4000-8000-000000000001', 'f0000000-0000-4000-8000-000000000001', 'removed', 'bundle', now(), 'paid');
SET LOCAL session_replication_role = origin;

DO $$
DECLARE
  buyer uuid := 'a0000000-0000-4000-8000-000000000001'; unpaid uuid := 'a0000000-0000-4000-8000-000000000002';
  teacher uuid := 'a0000000-0000-4000-8000-000000000003'; admin uuid := 'a0000000-0000-4000-8000-000000000004';
  former uuid := 'a0000000-0000-4000-8000-000000000005';
  h record; u uuid;
BEGIN
  -- 1. Events
  PERFORM pg_temp.expect('1a visitor gets no event link', pg_temp.links(NULL, 'event'), '');
  PERFORM pg_temp.expect('1b buyer gets the links of their events', pg_temp.links(buyer, 'event'), '1:paid-room 2:free-room');
  PERFORM pg_temp.expect('1c started but not paid gives nothing', pg_temp.links(unpaid, 'event'), '');
  PERFORM pg_temp.expect('1d refunded, or an earlier date, gives nothing', pg_temp.links(former, 'event'), '');
  PERFORM pg_temp.expect('1e admin gets all', pg_temp.links(admin, 'event'), '1:paid-room 2:free-room');
  PERFORM pg_temp.expect('1f being an instructor gives nothing for events', pg_temp.links(teacher, 'event'), '');

  -- 2. Services
  PERFORM pg_temp.expect('2a visitor gets the free published one only', pg_temp.links(NULL, 'service'), '2:free-cal');
  PERFORM pg_temp.expect('2b buyer gets the paid one too', pg_temp.links(buyer, 'service'), '1:paid-cal+company-cal 2:free-cal');
  PERFORM pg_temp.expect('2c started but not paid', pg_temp.links(unpaid, 'service'), '2:free-cal');
  PERFORM pg_temp.expect('2d refunded', pg_temp.links(former, 'service'), '2:free-cal');
  PERFORM pg_temp.expect('2e an invoice order gives access', pg_temp.links(teacher, 'service'), '2:free-cal 4:only-company-cal');
  PERFORM pg_temp.expect('2f admin gets all, drafts too', pg_temp.links(admin, 'service'), '1:paid-cal+company-cal 2:free-cal 3:draft-cal 4:only-company-cal');

  -- 3. Courses
  PERFORM pg_temp.expect('3a visitor', pg_temp.links(NULL, 'course'), '');
  PERFORM pg_temp.expect('3b with coaching: yes, without: no', pg_temp.links(buyer, 'course'), '1:coach-1');
  PERFORM pg_temp.expect('3c started but not paid', pg_temp.links(unpaid, 'course'), '');
  PERFORM pg_temp.expect('3d removed participant', pg_temp.links(former, 'course'), '');
  PERFORM pg_temp.expect('3e instructor gets their own course only', pg_temp.links(teacher, 'course'), '1:coach-1');
  PERFORM pg_temp.expect('3f admin', pg_temp.links(admin, 'course'), '1:coach-1 2:coach-2');

  -- 4. The parameters only narrow the answer
  PERFORM pg_temp.expect('4a asking for another id gives nothing', pg_temp.as_user(unpaid,
    'SELECT count(*)::text FROM public.get_meeting_links(''event'', ARRAY[''e0000000-0000-4000-8000-000000000001'']::uuid[])'), '0');
  PERFORM pg_temp.expect('4b one id', pg_temp.as_user(buyer,
    'SELECT string_agg(url, '','') FROM public.get_meeting_links(''event'', ARRAY[''e0000000-0000-4000-8000-000000000002'']::uuid[])'), 'free-room');
  PERFORM pg_temp.expect('4c unknown kind', pg_temp.links(admin, 'anything'), '');

  -- 5. The columns cannot be read directly, not even by admin; every other column can
  FOR h IN SELECT * FROM (VALUES ('events', 'location_url'), ('services', 'booking_url'), ('services', 'cal_link_company'), ('courses', 'coaching_cal_url')) v(tbl, col) LOOP
    FOREACH u IN ARRAY ARRAY[NULL, buyer, admin]::uuid[] LOOP
      PERFORM pg_temp.expect(format('5a %s.%s hidden from %s', h.tbl, h.col, coalesce(u::text, 'visitor')),
        pg_temp.as_user(u, format('SELECT %I::text FROM public.%I LIMIT 1', h.col, h.tbl)), 'error 42501');
    END LOOP;
  END LOOP;
  PERFORM pg_temp.expect('5b exactly those four are hidden', (
    SELECT string_agg(c.table_name || '.' || c.column_name, ' ' ORDER BY c.table_name, c.column_name)
    FROM information_schema.columns c WHERE c.table_schema = 'public' AND c.table_name IN ('events', 'services', 'courses')
      AND NOT (has_column_privilege('anon', 'public.' || c.table_name, c.column_name, 'SELECT')
           AND has_column_privilege('authenticated', 'public.' || c.table_name, c.column_name, 'SELECT'))),
    'courses.coaching_cal_url events.location_url services.booking_url services.cal_link_company');

  PERFORM pg_temp.expect('5c a visitor sees that a company calendar exists', pg_temp.as_user(NULL,
    'SELECT string_agg(right(id::text, 1), '' '' ORDER BY id) FROM public.services WHERE has_company_calendar'), '1');

  -- 6. Saving still works, for admin and for an instructor
  PERFORM pg_temp.expect('6a admin changes a link', pg_temp.as_user(admin,
    'UPDATE public.events SET location_url = ''new-room'' WHERE id = ''e0000000-0000-4000-8000-000000000001'' RETURNING id::text'), 'e0000000-0000-4000-8000-000000000001');
  PERFORM pg_temp.expect('6b instructor saves their course', pg_temp.as_user(teacher,
    'UPDATE public.courses SET title = ''One b'', coaching_cal_url = ''coach-1b'' WHERE id = ''c0000000-0000-4000-8000-000000000001'' RETURNING id::text'), 'c0000000-0000-4000-8000-000000000001');
  PERFORM pg_temp.expect('6c the new links are handed out', pg_temp.links(admin, 'event') || ' ' || pg_temp.links(buyer, 'course'), '1:new-room 2:free-room 1:coach-1b');
END $$;

ROLLBACK;
