-- SQL test for migration 20261204100000: invoice purchases of courses and access for 'invoiced'.
-- Runs locally against `supabase start` (never against production), after the migrations have been applied:
--   docker exec -i supabase_db_<project_id> psql -U postgres -v ON_ERROR_STOP=1 -X < supabase/tests/fakturabetalning_kurser.sql
-- Everything happens in a transaction that is rolled back. Every check prints "OK ..." (NOTICE) or raises an error.

BEGIN;

INSERT INTO auth.users (id, email, instance_id, aud, role)
VALUES
  ('a0000000-0000-4000-8000-000000000001', 'admin@test.invalid',  '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated'),
  ('a0000000-0000-4000-8000-000000000002', 'instr@test.invalid',  '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated'),
  ('a0000000-0000-4000-8000-000000000003', 'kund1@test.invalid',  '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated'),
  ('a0000000-0000-4000-8000-000000000004', 'kund2@test.invalid',  '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated'),
  ('a0000000-0000-4000-8000-000000000005', 'kund3@test.invalid',  '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated'),
  ('a0000000-0000-4000-8000-000000000006', 'kund4@test.invalid',  '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated');
INSERT INTO public.profiles (id, email)
SELECT id, email FROM auth.users WHERE email LIKE '%@test.invalid' ON CONFLICT (id) DO NOTHING;
UPDATE public.profiles SET is_admin = true      WHERE id = 'a0000000-0000-4000-8000-000000000001';
UPDATE public.profiles SET is_instructor = true WHERE id = 'a0000000-0000-4000-8000-000000000002';

INSERT INTO public.courses (id, title, slug, is_published, is_free, price_cents, price_company_cents) VALUES
  ('c0000000-0000-4000-8000-00000000000a', 'Fakturakurs', 'test-fakturakurs', true, false, 100000, 80000);
INSERT INTO public.courses (id, title, slug, is_published, is_free) VALUES
  ('c0000000-0000-4000-8000-00000000000b', 'Annan kurs', 'test-annan-kurs', true, false);
-- A cohort with at most 2 seats; one cohort in the other course.
INSERT INTO public.cohorts (id, course_id, name, start_date, is_default, max_participants) VALUES
  ('f0000000-0000-4000-8000-00000000000a', 'c0000000-0000-4000-8000-00000000000a', 'Omgång A', current_date, true, 2),
  ('f0000000-0000-4000-8000-00000000000b', 'c0000000-0000-4000-8000-00000000000b', 'Omgång B', current_date, true, NULL);
INSERT INTO public.course_instructors (course_id, user_id) VALUES
  ('c0000000-0000-4000-8000-00000000000a', 'a0000000-0000-4000-8000-000000000002');
INSERT INTO public.modules (id, course_id, title) VALUES
  ('d0000000-0000-4000-8000-00000000000a', 'c0000000-0000-4000-8000-00000000000a', 'Modul A');
INSERT INTO public.lessons (id, module_id, title) VALUES
  ('e0000000-0000-4000-8000-00000000000a', 'd0000000-0000-4000-8000-00000000000a', 'Lektion A');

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

CREATE FUNCTION pg_temp.as_anon(p_sql text) RETURNS text
LANGUAGE plpgsql AS $$
DECLARE n int;
BEGIN
  PERFORM set_config('request.jwt.claims', '', true);
  SET LOCAL ROLE anon;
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
GRANT ALL ON FUNCTION pg_temp.as_anon(text) TO PUBLIC;

CREATE FUNCTION pg_temp.expect(p_label text, p_got text, p_want text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  IF p_got NOT LIKE p_want THEN
    RAISE EXCEPTION '% — expected "%", got "%"', p_label, p_want, p_got;
  END IF;
  RAISE NOTICE 'OK % (%)', p_label, p_got;
END $$;

-- Calls create_course_invoice_order as service_role (postgres here) and returns the id or 'hint:<hint>'.
CREATE FUNCTION pg_temp.order_course(p_user uuid, p_course uuid, p_cohort uuid) RETURNS text
LANGUAGE plpgsql AS $$
DECLARE v_id uuid; v_hint text;
BEGIN
  v_id := public.create_course_invoice_order(p_user, p_course, p_cohort, 'course', 'SEK',
    'Test AB', '556677-8899', 'Gatan 1, 111 22 Stad', 'ekonomi@test.invalid', NULL, 'SE',
    80000, 25, 20000, 'moms', NULL, 0);
  RETURN v_id::text;
EXCEPTION WHEN OTHERS THEN
  GET STACKED DIAGNOSTICS v_hint = PG_EXCEPTION_HINT;
  RETURN 'hint:' || coalesce(v_hint, SQLSTATE);
END $$;

DO $$
DECLARE
  v_admin uuid := 'a0000000-0000-4000-8000-000000000001';
  v_instr uuid := 'a0000000-0000-4000-8000-000000000002';
  k1 uuid := 'a0000000-0000-4000-8000-000000000003';
  k2 uuid := 'a0000000-0000-4000-8000-000000000004';
  k3 uuid := 'a0000000-0000-4000-8000-000000000005';
  k4 uuid := 'a0000000-0000-4000-8000-000000000006';
  cA uuid := 'c0000000-0000-4000-8000-00000000000a';
  cB uuid := 'c0000000-0000-4000-8000-00000000000b';
  hA uuid := 'f0000000-0000-4000-8000-00000000000a';
  hB uuid := 'f0000000-0000-4000-8000-00000000000b';
  lesson uuid := 'e0000000-0000-4000-8000-00000000000a';
  r text;
  e1 uuid; e2 uuid; e3 uuid;
BEGIN
  -- ── 1. Users cannot create invoiced/paid themselves ──────────────────────
  PERFORM pg_temp.expect('1a user cannot create an invoiced enrollment',
    pg_temp.as_user(k1, format($q$INSERT INTO public.enrollments (user_id, course_id, cohort_id, payment_status) VALUES (%L, %L, %L, 'invoiced')$q$, k1, cA, hA)), 'fel%');
  PERFORM pg_temp.expect('1b user cannot create a paid enrollment',
    pg_temp.as_user(k1, format($q$INSERT INTO public.enrollments (user_id, course_id, cohort_id, payment_status) VALUES (%L, %L, %L, 'paid')$q$, k1, cA, hA)), 'fel%');
  PERFORM pg_temp.expect('1c user cannot call create_course_invoice_order',
    pg_temp.as_user(k1, format($q$SELECT public.create_course_invoice_order(%L, %L, %L, 'course', 'SEK', 'A', '556677-8899', 'adress 1', 'a@b.test', NULL, 'SE', 80000, 25, 20000, 'moms', NULL, 0)$q$, k1, cA, hA)), 'fel 42501%');
  PERFORM pg_temp.expect('1d anon cannot call create_course_invoice_order',
    pg_temp.as_anon(format($q$SELECT public.create_course_invoice_order(%L, %L, %L, 'course', 'SEK', 'A', '556677-8899', 'adress 1', 'a@b.test', NULL, 'SE', 80000, 25, 20000, 'moms', NULL, 0)$q$, k1, cA, hA)), 'fel 42501%');

  -- ── 2. Order: row + snapshot, immediate access ────────────────────────────
  r := pg_temp.order_course(k1, cA, hA);
  PERFORM pg_temp.expect('2a the order gives an id', r, '________-____-____-____-____________');
  e1 := r::uuid;
  IF (SELECT payment_status FROM public.enrollments WHERE id = e1) <> 'invoiced' THEN
    RAISE EXCEPTION '2b status did not become invoiced';
  END IF;
  IF (SELECT net_amount_cents + tax_amount_cents FROM public.enrollment_invoices WHERE enrollment_id = e1) <> 100000 THEN
    RAISE EXCEPTION '2c snapshot missing or has the wrong amount';
  END IF;
  RAISE NOTICE 'OK 2b/2c invoiced row and snapshot (gross 100000)';

  PERFORM pg_temp.expect('2d invoiced gives lesson access',
    pg_temp.as_user(k1, format('SELECT 1 FROM public.lessons WHERE id = %L', lesson)), 'n=1');
  PERFORM pg_temp.expect('2e no enrollment, no lesson access',
    pg_temp.as_user(k2, format('SELECT 1 FROM public.lessons WHERE id = %L', lesson)), 'n=0');
  PERFORM pg_temp.expect('2f invoiced may save progress',
    pg_temp.as_user(k1, format('INSERT INTO public.lesson_progress (user_id, lesson_id) VALUES (%L, %L)', k1, lesson)), 'n=1');
  PERFORM pg_temp.expect('2g without an enrollment you may not save progress',
    pg_temp.as_user(k2, format('INSERT INTO public.lesson_progress (user_id, lesson_id) VALUES (%L, %L)', k2, lesson)), 'fel%');

  -- ── 3. The invoice details are only visible to admin ──────────────────────
  PERFORM pg_temp.expect('3a the buyer sees their own enrollment',
    pg_temp.as_user(k1, format('SELECT 1 FROM public.enrollments WHERE id = %L', e1)), 'n=1');
  PERFORM pg_temp.expect('3b the buyer does not see the invoice snapshot',
    pg_temp.as_user(k1, format('SELECT 1 FROM public.enrollment_invoices WHERE enrollment_id = %L', e1)), 'n=0');
  PERFORM pg_temp.expect('3c the course''s instructor sees the enrollment but not the invoice details',
    pg_temp.as_user(v_instr, format('SELECT 1 FROM public.enrollment_invoices WHERE enrollment_id = %L', e1)), 'n=0');
  PERFORM pg_temp.expect('3d admin sees the invoice snapshot',
    pg_temp.as_user(v_admin, format('SELECT 1 FROM public.enrollment_invoices WHERE enrollment_id = %L', e1)), 'n=1');
  PERFORM pg_temp.expect('3e anon cannot reach the table',
    pg_temp.as_anon('SELECT 1 FROM public.enrollment_invoices'), 'fel 42501%');
  PERFORM pg_temp.expect('3f anon cannot reach the view',
    pg_temp.as_anon('SELECT 1 FROM public.invoice_orders'), 'fel 42501%');
  PERFORM pg_temp.expect('3g the buyer cannot write to the snapshot',
    pg_temp.as_user(k1, format('UPDATE public.enrollment_invoices SET net_amount_cents = 1 WHERE enrollment_id = %L', e1)), 'fel%');
  PERFORM pg_temp.expect('3h the buyer cannot lift their row to paid',
    pg_temp.as_user(k1, format($q$UPDATE public.enrollments SET payment_status = 'paid' WHERE id = %L$q$, e1)), '%');
  IF (SELECT payment_status FROM public.enrollments WHERE id = e1) <> 'invoiced' THEN
    RAISE EXCEPTION '3h status was changed by the user';
  END IF;
  PERFORM pg_temp.expect('3i the view shows the course invoice to admin',
    pg_temp.as_user(v_admin, format($q$SELECT 1 FROM public.invoice_orders WHERE kind = 'course' AND id = %L AND purchase_type = 'course' AND item_title = 'Fakturakurs'$q$, e1)), 'n=1');
  PERFORM pg_temp.expect('3j the view does not show the course invoice to the instructor',
    pg_temp.as_user(v_instr, format($q$SELECT 1 FROM public.invoice_orders WHERE id = %L$q$, e1)), 'n=0');

  -- ── 4. Duplicate purchase, removed, foreign cohort, capacity ──────────────
  PERFORM pg_temp.expect('4a already invoice-purchased is denied', pg_temp.order_course(k1, cA, hA), 'hint:already_enrolled');
  PERFORM pg_temp.expect('4b cohort from another course is denied', pg_temp.order_course(k2, cA, hB), 'hint:cohort_mismatch');
  e2 := pg_temp.order_course(k2, cA, hA)::uuid;
  RAISE NOTICE 'OK 4c the second buyer gets a seat';
  PERFORM pg_temp.expect('4d the third buyer is denied when the cohort is full (max 2)', pg_temp.order_course(k3, cA, hA), 'hint:cohort_full');
  IF (SELECT taken FROM public.get_cohort_seats(cA) WHERE cohort_id = hA) <> 2 THEN
    RAISE EXCEPTION '4e invoiced does not count as a taken seat';
  END IF;
  RAISE NOTICE 'OK 4e invoiced counts as a taken seat (2/2)';

  -- reserve_cohort_seat (card purchase) must not overwrite an active invoice enrollment
  BEGIN
    PERFORM public.reserve_cohort_seat(k1, cA, hA, 'course', now() + interval '31 minutes');
    RAISE EXCEPTION '4f card purchase overwrote the invoice enrollment';
  EXCEPTION WHEN SQLSTATE 'P0001' THEN
    RAISE NOTICE 'OK 4f reserve_cohort_seat denies invoiced (not_reservable)';
  END;
  IF (SELECT payment_status FROM public.enrollments WHERE id = e1) <> 'invoiced' THEN
    RAISE EXCEPTION '4g the row was changed';
  END IF;

  -- ── 5. Admin RPCs require admin ──────────────────────────────────────────
  PERFORM pg_temp.expect('5a user is denied mark_course_invoice_paid',
    pg_temp.as_user(k1, format('SELECT public.mark_course_invoice_paid(%L)', e1)), 'fel 42501%');
  PERFORM pg_temp.expect('5b instructor is denied mark_course_invoice_paid',
    pg_temp.as_user(v_instr, format('SELECT public.mark_course_invoice_paid(%L)', e1)), 'fel 42501%');
  PERFORM pg_temp.expect('5c user is denied cancel_course_invoice',
    pg_temp.as_user(k1, format('SELECT public.cancel_course_invoice(%L)', e1)), 'fel 42501%');
  PERFORM pg_temp.expect('5d user is denied mark_course_invoice_sent',
    pg_temp.as_user(k1, format('SELECT public.mark_course_invoice_sent(%L, %L, NULL)', e1, 'F-1')), 'fel 42501%');
  PERFORM pg_temp.expect('5e anon is denied',
    pg_temp.as_anon(format('SELECT public.mark_course_invoice_paid(%L)', e1)), 'fel 42501%');
  IF has_function_privilege('anon', 'public.mark_course_invoice_paid(uuid)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.mark_course_invoice_sent(uuid,text,date)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.cancel_course_invoice(uuid)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.create_course_invoice_order(uuid,uuid,uuid,text,text,text,text,text,text,text,text,integer,numeric,integer,text,text,integer)', 'EXECUTE') THEN
    RAISE EXCEPTION '5f wrong execute privilege';
  END IF;
  RAISE NOTICE 'OK 5f the privileges are correct';

  -- ── 6. Fakturerad, betald, makulerad ──────────────────────────────────────
  PERFORM pg_temp.expect('6a admin marks as invoiced',
    pg_temp.as_user(v_admin, format('SELECT public.mark_course_invoice_sent(%L, %L, %L)', e1, ' F-2026-1 ', '2026-12-05')), 'n=1');
  IF (SELECT invoice_number || '/' || invoice_sent_at FROM public.enrollment_invoices WHERE enrollment_id = e1) <> 'F-2026-1/2026-12-05' THEN
    RAISE EXCEPTION '6b invoice number/date came out wrong';
  END IF;
  PERFORM pg_temp.expect('6c admin marks as paid',
    pg_temp.as_user(v_admin, format('SELECT public.mark_course_invoice_paid(%L)', e1)), 'n=1');
  IF (SELECT payment_status || '/' || amount_paid_cents || '/' || (paid_at IS NOT NULL)::text FROM public.enrollments WHERE id = e1) <> 'paid/100000/true' THEN
    RAISE EXCEPTION '6d status/amount/paid_at came out wrong';
  END IF;
  RAISE NOTICE 'OK 6d paid with gross 100000 and paid_at';
  PERFORM pg_temp.expect('6e paid cannot be marked again',
    pg_temp.as_user(v_admin, format('SELECT public.mark_course_invoice_paid(%L)', e1)), 'fel P0002%');
  PERFORM pg_temp.expect('6f paid cannot be cancelled',
    pg_temp.as_user(v_admin, format('SELECT public.cancel_course_invoice(%L)', e1)), 'fel P0002%');
  PERFORM pg_temp.expect('6g paid keeps lesson access',
    pg_temp.as_user(k1, format('SELECT 1 FROM public.lessons WHERE id = %L', lesson)), 'n=1');

  PERFORM pg_temp.expect('6h admin cancels an unpaid one',
    pg_temp.as_user(v_admin, format('SELECT public.cancel_course_invoice(%L)', e2)), 'n=1');
  IF (SELECT payment_status FROM public.enrollments WHERE id = e2) <> 'cancelled'
     OR (SELECT cancelled_at FROM public.enrollment_invoices WHERE enrollment_id = e2) IS NULL THEN
    RAISE EXCEPTION '6i cancellation did not set status/cancelled_at';
  END IF;
  PERFORM pg_temp.expect('6j cancelled loses access',
    pg_temp.as_user(k2, format('SELECT 1 FROM public.lessons WHERE id = %L', lesson)), 'n=0');
  IF (SELECT taken FROM public.get_cohort_seats(cA) WHERE cohort_id = hA) <> 1 THEN
    RAISE EXCEPTION '6k cancelled row keeps the seat';
  END IF;
  RAISE NOTICE 'OK 6k cancelled row releases the seat (1/2)';

  -- ── 6n. A cancelled invoice bought again by card is not shown as a paid invoice ──
  PERFORM public.reserve_cohort_seat(k2, cA, hA, 'course', now() + interval '31 minutes');
  UPDATE public.enrollments SET payment_status = 'paid', paid_at = now(), amount_paid_cents = 100000 WHERE id = e2;
  PERFORM pg_temp.expect('6n the view shows a cancelled invoice as cancelled even after a card purchase',
    pg_temp.as_user(v_admin, format($q$SELECT 1 FROM public.invoice_orders WHERE id = %L AND payment_status = 'cancelled' AND paid_at IS NULL AND amount_paid_cents IS NULL$q$, e2)), 'n=1');
  UPDATE public.enrollments SET payment_status = 'cancelled', paid_at = NULL, amount_paid_cents = 0 WHERE id = e2;

  -- Buyer 3 now gets the released seat.
  e3 := pg_temp.order_course(k3, cA, hA)::uuid;
  RAISE NOTICE 'OK 6l a released seat can be taken';
  PERFORM pg_temp.expect('6m full cohort again (2/2)', pg_temp.order_course(k4, cA, hA), 'hint:cohort_full');

  -- ── 6o. An ongoing card purchase blocks invoice purchases ─────────────────
  PERFORM public.reserve_cohort_seat(k4, cB, hB, 'course', now() + interval '31 minutes');
  PERFORM pg_temp.expect('6o a live reservation denies invoice purchases', pg_temp.order_course(k4, cB, hB), 'hint:checkout_in_progress');
  UPDATE public.enrollments SET seat_reserved_until = now() - interval '1 minute' WHERE user_id = k4 AND course_id = cB;
  IF pg_temp.order_course(k4, cB, hB) LIKE 'hint:%' THEN
    RAISE EXCEPTION '6p an expired reservation must not block';
  END IF;
  RAISE NOTICE 'OK 6p an expired reservation does not block';

  -- ── 7. Remove and restore an invoice enrollment ──────────────────────────
  PERFORM pg_temp.expect('7a the instructor removes an invoiced participant',
    pg_temp.as_user(v_instr, format('SELECT public.remove_enrollment(%L, %L)', cA, k3)), 'n=1');
  IF (SELECT payment_status || '/' || status_before_removal FROM public.enrollments WHERE id = e3) <> 'removed/invoiced' THEN
    RAISE EXCEPTION '7b the status before removal was not saved';
  END IF;
  PERFORM pg_temp.expect('7c removed loses access',
    pg_temp.as_user(k3, format('SELECT 1 FROM public.lessons WHERE id = %L', lesson)), 'n=0');
  PERFORM pg_temp.expect('7d a removed participant cannot order again', pg_temp.order_course(k3, cA, hA), 'hint:enrollment_removed');
  PERFORM pg_temp.expect('7e the view shows a removed invoice as invoiced',
    pg_temp.as_user(v_admin, format($q$SELECT 1 FROM public.invoice_orders WHERE id = %L AND payment_status = 'invoiced'$q$, e3)), 'n=1');
  PERFORM pg_temp.expect('7f the instructor restores',
    pg_temp.as_user(v_instr, format('SELECT public.restore_enrollment(%L, %L)', cA, k3)), 'n=1');
  IF (SELECT payment_status FROM public.enrollments WHERE id = e3) <> 'invoiced' THEN
    RAISE EXCEPTION '7g restore did not become invoiced (must never become paid)';
  END IF;
  RAISE NOTICE 'OK 7g restored as invoiced';
  PERFORM pg_temp.expect('7h access back after restore',
    pg_temp.as_user(k3, format('SELECT 1 FROM public.lessons WHERE id = %L', lesson)), 'n=1');

  -- admin marks a removed invoice as paid: it stays removed, is restored as paid
  PERFORM pg_temp.expect('7i admin removes', pg_temp.as_user(v_admin, format('SELECT public.remove_enrollment(%L, %L)', cA, k3)), 'n=1');
  PERFORM pg_temp.expect('7j admin marks a removed invoice as paid',
    pg_temp.as_user(v_admin, format('SELECT public.mark_course_invoice_paid(%L)', e3)), 'n=1');
  IF (SELECT payment_status || '/' || status_before_removal FROM public.enrollments WHERE id = e3) <> 'removed/paid' THEN
    RAISE EXCEPTION '7k removed row marked as paid got the wrong status';
  END IF;
  PERFORM pg_temp.expect('7l admin restores', pg_temp.as_user(v_admin, format('SELECT public.restore_enrollment(%L, %L)', cA, k3)), 'n=1');
  IF (SELECT payment_status FROM public.enrollments WHERE id = e3) <> 'paid' THEN
    RAISE EXCEPTION '7m restore did not become paid';
  END IF;
  RAISE NOTICE 'OK 7m restored as paid';

  -- ── 8. Business price: only admin changes it ──────────────────────────────
  PERFORM pg_temp.expect('8a the instructor cannot change price_company_cents',
    pg_temp.as_user(v_instr, format('UPDATE public.courses SET price_company_cents = 1 WHERE id = %L', cA)), 'fel 42501%');
  PERFORM pg_temp.expect('8b admin changes price_company_cents',
    pg_temp.as_user(v_admin, format('UPDATE public.courses SET price_company_cents = 70000 WHERE id = %L', cA)), 'n=1');
  PERFORM pg_temp.expect('8c a negative business price is denied',
    pg_temp.as_user(v_admin, format('UPDATE public.courses SET price_company_cents = -1 WHERE id = %L', cA)), 'fel 23514%');

  -- ── 9. get_admin_users: course titles for invoice purchases too ──────────
  IF NOT EXISTS (SELECT 1 FROM public.get_admin_users() u WHERE u.id = k3 AND 'Fakturakurs' = ANY (u.course_titles)) THEN
    RAISE EXCEPTION '9a get_admin_users is missing the course';
  END IF;
  RAISE NOTICE 'OK 9a get_admin_users includes the invoice-purchased course';
END $$;

ROLLBACK;
