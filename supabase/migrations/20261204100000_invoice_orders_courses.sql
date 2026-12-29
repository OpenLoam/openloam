-- invoice orders for courses (businesses) and access for the status 'invoiced'.
--
-- Decisions (night pass 2026-12-04):
--  * courses.price_company_cents (optional business price excl. tax, like services). Without it the
--    net is derived from the private price with the tax profile (the same rule as services).
--  * enrollments.payment_status gets 'invoiced' (gives access like 'paid') and 'cancelled' (cancelled invoice,
--    no access). The row is only created by the RPC create_course_invoice_order (service_role); no
--    INSERT/UPDATE policy for users changes (the INSERT policy still requires 'free').
--  * The invoice details are stored as a snapshot in a SEPARATE table, enrollment_invoices (only admin reads),
--    not as columns on enrollments: instructors have SELECT on enrollments in their courses and must not see
--    customers' org. numbers, addresses and invoice emails.
--  * The view invoice_orders (security_invoker) merges service and course invoices for the admin list,
--    the overview cards and the Payments tab.
--  * 'invoiced' can be removed/restored by remove_enrollment/restore_enrollment like 'free'/'paid'
--    (status_before_removal can also be 'invoiced'); admin can also mark as paid/cancel a
--    removed invoice. Only 'removed' can be restored, so an instructor can still never
--    lift a row to 'paid'.
--  * Every place that lets in 'free'/'paid' now also lets in 'invoiced': lesson RLS,
--    can_write_lesson_data, the seat count and the capacity trigger, the reminder functions,
--    get_admin_users. 'cancelled' never counts as active.
--  * The functions are copied from their latest definition, WITH the guard (admin/instructor), SECURITY DEFINER
--    and search_path; grants are kept by CREATE OR REPLACE but repeated below.

-- ── 1. courses.price_company_cents ──────────────────────────────────────────
ALTER TABLE public.courses
  ADD COLUMN IF NOT EXISTS price_company_cents integer;
ALTER TABLE public.courses DROP CONSTRAINT IF EXISTS courses_price_company_cents_check;
ALTER TABLE public.courses ADD CONSTRAINT courses_price_company_cents_check
  CHECK (price_company_cents IS NULL OR price_company_cents >= 0);

-- Instructors may not change prices. On INSERT the value is forced to NULL, on UPDATE a change is denied.
CREATE OR REPLACE FUNCTION public.protect_course_commerce_columns() RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NULL OR public.is_admin() THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    NEW.is_free := true;
    NEW.price_cents := 0;
    NEW.price_company_cents := NULL;
    NEW.currency := 'SEK';
    NEW.coaching_price_cents := 0;
    NEW.discord_category_id := NULL;
    NEW.discord_structure_created_at := NULL;
    RETURN NEW;
  END IF;

  IF NEW.is_free IS DISTINCT FROM OLD.is_free
     OR NEW.price_cents IS DISTINCT FROM OLD.price_cents
     OR NEW.price_company_cents IS DISTINCT FROM OLD.price_company_cents
     OR NEW.currency IS DISTINCT FROM OLD.currency
     OR NEW.coaching_price_cents IS DISTINCT FROM OLD.coaching_price_cents
     OR NEW.discord_category_id IS DISTINCT FROM OLD.discord_category_id
     OR NEW.discord_structure_created_at IS DISTINCT FROM OLD.discord_structure_created_at THEN
    RAISE EXCEPTION 'Otillåtet: pris, gratisflagga och Discord-koppling kan bara ändras av admin.'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.protect_course_commerce_columns() FROM PUBLIC, anon, authenticated;
GRANT ALL ON FUNCTION public.protect_course_commerce_columns() TO service_role;

-- ── 2. Status values on enrollments ─────────────────────────────────────────
ALTER TABLE public.enrollments DROP CONSTRAINT IF EXISTS enrollments_payment_status_check;
ALTER TABLE public.enrollments ADD CONSTRAINT enrollments_payment_status_check
  CHECK (payment_status = ANY (ARRAY['free', 'pending', 'paid', 'failed', 'refunded', 'removed', 'invoiced', 'cancelled']));

-- A removed row must be restorable correctly (an unpaid invoice too).
ALTER TABLE public.enrollments DROP CONSTRAINT IF EXISTS enrollments_removed_consistent;
ALTER TABLE public.enrollments ADD CONSTRAINT enrollments_removed_consistent
  CHECK (
    payment_status <> 'removed'
    OR (removed_at IS NOT NULL AND status_before_removal IN ('free', 'paid', 'invoiced'))
  );

-- ── 3. enrollment_invoices: snapshot of the invoice details (only admin reads) ──
CREATE TABLE IF NOT EXISTS public.enrollment_invoices (
  enrollment_id        uuid PRIMARY KEY REFERENCES public.enrollments(id) ON DELETE CASCADE,
  created_at           timestamptz NOT NULL DEFAULT now(),
  invoice_company_name text NOT NULL CHECK (char_length(invoice_company_name) <= 200),
  invoice_org_nr       text NOT NULL CHECK (char_length(invoice_org_nr) <= 40),
  invoice_address      text NOT NULL CHECK (char_length(invoice_address) <= 500),
  invoice_email        text NOT NULL CHECK (char_length(invoice_email) <= 254),
  invoice_reference    text CHECK (char_length(invoice_reference) <= 100),
  invoice_country      text,
  invoice_number       text,
  invoice_sent_at      date,
  net_amount_cents     integer NOT NULL CHECK (net_amount_cents > 0),
  tax_rate             numeric(5,2) NOT NULL,
  tax_amount_cents     integer NOT NULL,
  tax_name             text,
  coupon_code          text,
  discount_cents       integer,
  cancelled_at         timestamptz
);

ALTER TABLE public.enrollment_invoices ENABLE ROW LEVEL SECURITY;

-- Read only, admin only. Writes happen exclusively via the SECURITY DEFINER RPCs below and
-- service_role; there is no write policy.
DROP POLICY IF EXISTS "Admin läser kursfakturor" ON public.enrollment_invoices;
CREATE POLICY "Admin läser kursfakturor" ON public.enrollment_invoices
  FOR SELECT TO authenticated
  USING ((SELECT public.is_admin()));

REVOKE ALL ON TABLE public.enrollment_invoices FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.enrollment_invoices TO authenticated;
GRANT ALL ON TABLE public.enrollment_invoices TO service_role;

-- ── 4. The view invoice_orders: service and course invoices in one list ─────
-- security_invoker: the caller's RLS applies. Admin sees everything; an ordinary user sees at most their own
-- service invoices (enrollment_invoices is admin-only, so course invoices are never visible to others).
-- For a removed course row the status it had before removal is shown, so that admin can handle the invoice.
CREATE OR REPLACE VIEW public.invoice_orders WITH (security_invoker = true) AS
  SELECT
    'service'::text AS kind,
    'service'::text AS purchase_type,
    sp.id,
    sp.user_id,
    NULL::uuid AS course_id,
    sp.created_at,
    sp.payment_status,
    sp.currency_paid,
    sp.invoice_company_name,
    sp.invoice_org_nr,
    sp.invoice_address,
    sp.invoice_email,
    sp.invoice_reference,
    sp.invoice_number,
    sp.invoice_sent_at,
    sp.net_amount_cents,
    sp.tax_rate,
    sp.tax_amount_cents,
    sp.tax_name,
    sp.coupon_code,
    sp.discount_cents,
    sp.paid_at,
    sp.amount_paid_cents,
    s.title AS item_title
  FROM public.service_purchases sp
  LEFT JOIN public.services s ON s.id = sp.service_id
  WHERE sp.invoice_company_name IS NOT NULL
  UNION ALL
  SELECT
    'course'::text,
    e.purchase_type,
    e.id,
    e.user_id,
    e.course_id,
    ei.created_at,
    CASE WHEN ei.cancelled_at IS NOT NULL THEN 'cancelled'
         WHEN e.payment_status = 'removed' THEN e.status_before_removal
         ELSE e.payment_status END,
    e.currency_paid,
    ei.invoice_company_name,
    ei.invoice_org_nr,
    ei.invoice_address,
    ei.invoice_email,
    ei.invoice_reference,
    ei.invoice_number,
    ei.invoice_sent_at,
    ei.net_amount_cents,
    ei.tax_rate,
    ei.tax_amount_cents,
    ei.tax_name,
    ei.coupon_code,
    ei.discount_cents,
    -- A cancelled invoice may have been bought again by card (the row is reused): that payment is not the invoice's.
    CASE WHEN ei.cancelled_at IS NULL THEN e.paid_at END,
    CASE WHEN ei.cancelled_at IS NULL THEN e.amount_paid_cents END,
    c.title
  FROM public.enrollment_invoices ei
  JOIN public.enrollments e ON e.id = ei.enrollment_id
  JOIN public.courses c ON c.id = e.course_id;

REVOKE ALL ON TABLE public.invoice_orders FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.invoice_orders TO authenticated, service_role;

-- ── 5. Create a course invoice purchase (only edge function/service_role) ───
-- Atomic under an advisory lock per user + course: duplicate check, capacity and insert belong
-- together. The same rules as create-checkout-session: an already active enrollment is denied ('already_enrolled'),
-- a removed participant is denied ('enrollment_removed'), the cohort must belong to the course
-- ('cohort_mismatch') and have a seat ('cohort_full'). The errors carry a hint so the edge function can map them.
-- An earlier pending/failed/refunded/cancelled row is reused (unique (user, course)); any
-- Stripe session is detached so that it cannot change the row later.
CREATE OR REPLACE FUNCTION public.create_course_invoice_order(
  p_user uuid, p_course uuid, p_cohort uuid, p_purchase_type text, p_currency text,
  p_company_name text, p_org_nr text, p_address text, p_email text, p_reference text, p_country text,
  p_net_cents integer, p_tax_rate numeric, p_tax_cents integer, p_tax_name text,
  p_coupon_code text, p_discount_cents integer
) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_existing uuid;
  v_status   text;
  v_max      integer;
  v_course   uuid;
  v_found    boolean;
  v_id       uuid;
BEGIN
  IF p_purchase_type NOT IN ('course', 'bundle') THEN
    RAISE EXCEPTION 'Ogiltig köptyp.' USING ERRCODE = 'P0001', HINT = 'invalid_purchase_type';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext(p_user::text || p_course::text));

  -- Lock order as in reserve_cohort_seat: the enrollment row first, then the cohort.
  SELECT e.id, e.payment_status INTO v_existing, v_status
  FROM public.enrollments e WHERE e.user_id = p_user AND e.course_id = p_course
  FOR UPDATE;

  IF v_status IN ('free', 'paid', 'invoiced') THEN
    RAISE EXCEPTION 'Du är redan inskriven i denna kurs.' USING ERRCODE = 'P0001', HINT = 'already_enrolled';
  END IF;
  IF v_status = 'removed' THEN
    RAISE EXCEPTION 'Åtkomsten har tagits bort.' USING ERRCODE = 'P0001', HINT = 'enrollment_removed';
  END IF;
  -- A card purchase is in progress (live seat reservation): the invoice purchase is denied so the customer does not pay twice.
  IF v_status = 'pending' AND EXISTS (
    SELECT 1 FROM public.enrollments e WHERE e.id = v_existing AND e.seat_reserved_until > now()
  ) THEN
    RAISE EXCEPTION 'Ett kortköp pågår.' USING ERRCODE = 'P0001', HINT = 'checkout_in_progress';
  END IF;

  SELECT ch.max_participants, ch.course_id, true INTO v_max, v_course, v_found
  FROM public.cohorts ch WHERE ch.id = p_cohort
  FOR UPDATE;
  IF v_found IS NOT TRUE OR v_course IS DISTINCT FROM p_course THEN
    RAISE EXCEPTION 'Omgången hör inte till kursen.' USING ERRCODE = 'P0001', HINT = 'cohort_mismatch';
  END IF;

  IF v_max IS NOT NULL AND public._cohort_seats_taken(p_cohort, v_existing) >= v_max THEN
    RAISE EXCEPTION 'Omgången är fullbokad.' USING ERRCODE = 'P0001', HINT = 'cohort_full';
  END IF;

  IF v_existing IS NOT NULL THEN
    UPDATE public.enrollments
       SET payment_status = 'invoiced', purchase_type = p_purchase_type, cohort_id = p_cohort,
           currency_paid = p_currency, amount_paid_cents = 0, paid_at = NULL,
           stripe_session_id = NULL, stripe_payment_intent_id = NULL,
           seat_reserved_until = NULL, enrolled_at = now()
     WHERE id = v_existing;
    v_id := v_existing;
  ELSE
    INSERT INTO public.enrollments (user_id, course_id, cohort_id, payment_status, purchase_type, currency_paid)
    VALUES (p_user, p_course, p_cohort, 'invoiced', p_purchase_type, p_currency)
    RETURNING id INTO v_id;
  END IF;

  INSERT INTO public.enrollment_invoices (
    enrollment_id, invoice_company_name, invoice_org_nr, invoice_address, invoice_email, invoice_reference,
    invoice_country, net_amount_cents, tax_rate, tax_amount_cents, tax_name, coupon_code, discount_cents
  ) VALUES (
    v_id, p_company_name, p_org_nr, p_address, p_email, p_reference,
    p_country, p_net_cents, p_tax_rate, p_tax_cents, p_tax_name, p_coupon_code, p_discount_cents
  )
  ON CONFLICT (enrollment_id) DO UPDATE SET
    created_at = now(),
    invoice_company_name = EXCLUDED.invoice_company_name, invoice_org_nr = EXCLUDED.invoice_org_nr,
    invoice_address = EXCLUDED.invoice_address, invoice_email = EXCLUDED.invoice_email,
    invoice_reference = EXCLUDED.invoice_reference, invoice_country = EXCLUDED.invoice_country,
    invoice_number = NULL, invoice_sent_at = NULL, cancelled_at = NULL,
    net_amount_cents = EXCLUDED.net_amount_cents, tax_rate = EXCLUDED.tax_rate,
    tax_amount_cents = EXCLUDED.tax_amount_cents, tax_name = EXCLUDED.tax_name,
    coupon_code = EXCLUDED.coupon_code, discount_cents = EXCLUDED.discount_cents;

  RETURN v_id;
END;
$$;

REVOKE ALL ON FUNCTION public.create_course_invoice_order(uuid, uuid, uuid, text, text, text, text, text, text, text, text, integer, numeric, integer, text, text, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_course_invoice_order(uuid, uuid, uuid, text, text, text, text, text, text, text, text, integer, numeric, integer, text, text, integer) TO service_role;

-- ── 6. Admin RPCs for course invoices (never from users) ───────────────────
-- An invoice is "open" when the enrollment is 'invoiced', or 'removed' with status_before_removal 'invoiced'.
CREATE OR REPLACE FUNCTION public.mark_course_invoice_sent(
  p_enrollment_id uuid, p_invoice_number text DEFAULT NULL, p_sent_at date DEFAULT NULL
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.enrollments e
     WHERE e.id = p_enrollment_id
       AND (e.payment_status = 'invoiced' OR (e.payment_status = 'removed' AND e.status_before_removal = 'invoiced'))
  ) THEN
    RAISE EXCEPTION 'Fakturabeställningen finns inte eller är inte obetald' USING ERRCODE = 'P0002';
  END IF;
  UPDATE public.enrollment_invoices
     SET invoice_number  = NULLIF(btrim(p_invoice_number), ''),
         invoice_sent_at = COALESCE(p_sent_at, current_date)
   WHERE enrollment_id = p_enrollment_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Fakturabeställningen finns inte eller är inte obetald' USING ERRCODE = 'P0002';
  END IF;
END;
$$;

-- invoiced -> paid. A removed row stays removed, but is restored as paid.
CREATE OR REPLACE FUNCTION public.mark_course_invoice_paid(p_enrollment_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;
  UPDATE public.enrollments e
     SET payment_status        = CASE WHEN e.payment_status = 'removed' THEN e.payment_status ELSE 'paid' END,
         status_before_removal = CASE WHEN e.payment_status = 'removed' THEN 'paid' ELSE e.status_before_removal END,
         paid_at               = now(),
         amount_paid_cents     = ei.net_amount_cents + ei.tax_amount_cents
    FROM public.enrollment_invoices ei
   WHERE e.id = p_enrollment_id
     AND ei.enrollment_id = e.id
     AND (e.payment_status = 'invoiced' OR (e.payment_status = 'removed' AND e.status_before_removal = 'invoiced'));
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Fakturabeställningen finns inte eller är inte obetald' USING ERRCODE = 'P0002';
  END IF;
END;
$$;

-- Cancel: invoiced -> cancelled. Access ends (cancelled gives no access) and the seat is released.
CREATE OR REPLACE FUNCTION public.cancel_course_invoice(p_enrollment_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_code text;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;
  UPDATE public.enrollments e
     SET payment_status = 'cancelled', removed_at = NULL, removed_by = NULL, status_before_removal = NULL,
         seat_reserved_until = NULL
   WHERE e.id = p_enrollment_id
     AND (e.payment_status = 'invoiced' OR (e.payment_status = 'removed' AND e.status_before_removal = 'invoiced'));
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Fakturabeställningen finns inte eller är inte obetald' USING ERRCODE = 'P0002';
  END IF;
  UPDATE public.enrollment_invoices SET cancelled_at = now()
   WHERE enrollment_id = p_enrollment_id
  RETURNING coupon_code INTO v_code;
  -- The coupon the order used up is released.
  IF v_code IS NOT NULL THEN
    PERFORM public._decrement_coupon_uses(v_code);
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.mark_course_invoice_sent(uuid, text, date) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.mark_course_invoice_paid(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.cancel_course_invoice(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mark_course_invoice_sent(uuid, text, date) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.mark_course_invoice_paid(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.cancel_course_invoice(uuid) TO authenticated, service_role;

-- ── 7. Lesson access: 'invoiced' like 'paid' ────────────────────────────────
DROP POLICY IF EXISTS "Anmälda ser kursens lektioner" ON public.lessons;
CREATE POLICY "Anmälda ser kursens lektioner" ON public.lessons
  FOR SELECT TO authenticated
  USING (EXISTS (
    SELECT 1
      FROM public.modules m
      JOIN public.courses c ON c.id = m.course_id
      JOIN public.enrollments e ON e.course_id = m.course_id
     WHERE m.id = lessons.module_id
       AND c.is_published = true
       AND e.user_id = (SELECT auth.uid())
       AND e.payment_status = ANY (ARRAY['free', 'paid', 'invoiced'])
  ));

-- Progress and reflections: the same set as lesson RLS. Permission is decided by auth.uid().
CREATE OR REPLACE FUNCTION public.can_write_lesson_data(p_lesson uuid) RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT auth.uid() IS NOT NULL AND EXISTS (
    SELECT 1
    FROM public.lessons l
    JOIN public.modules m ON m.id = l.module_id
    WHERE l.id = p_lesson
      AND (
        public.is_admin()
        OR m.course_id = ANY (public.my_course_ids())
        OR EXISTS (
          SELECT 1 FROM public.enrollments e
          WHERE e.user_id = auth.uid()
            AND e.course_id = m.course_id
            AND e.payment_status IN ('free', 'paid', 'invoiced')
        )
      )
  );
$$;

REVOKE EXECUTE ON FUNCTION public.can_write_lesson_data(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_write_lesson_data(uuid) TO authenticated, service_role;

-- ── 8. Remove / restore: 'invoiced' is handled like 'free'/'paid' ──────────
CREATE OR REPLACE FUNCTION public.remove_enrollment(p_course uuid, p_user uuid) RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NULL
     OR NOT (public.is_admin() OR (public.is_instructor() AND public.owns_course(p_course))) THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;

  UPDATE public.enrollments
  SET status_before_removal = payment_status,
      payment_status = 'removed',
      removed_at = now(),
      removed_by = auth.uid()
  WHERE course_id = p_course
    AND user_id = p_user
    AND payment_status IN ('free', 'paid', 'invoiced');

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Ingen aktiv anmälan att ta bort' USING ERRCODE = 'P0002';
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.restore_enrollment(p_course uuid, p_user uuid) RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NULL
     OR NOT (public.is_admin() OR (public.is_instructor() AND public.owns_course(p_course))) THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;

  UPDATE public.enrollments
  SET payment_status = status_before_removal,
      status_before_removal = NULL,
      removed_at = NULL,
      removed_by = NULL
  WHERE course_id = p_course
    AND user_id = p_user
    AND payment_status = 'removed'
    AND status_before_removal IN ('free', 'paid', 'invoiced');

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Ingen borttagen anmälan att återställa' USING ERRCODE = 'P0002';
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.remove_enrollment(uuid, uuid), public.restore_enrollment(uuid, uuid)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.remove_enrollment(uuid, uuid), public.restore_enrollment(uuid, uuid)
  TO authenticated, service_role;

-- ── 9. Seats: 'invoiced' takes a seat ───────────────────────────────────────
-- Taken seats in a cohort: active free/paid/invoiced + pending with a live reservation.
CREATE OR REPLACE FUNCTION public._cohort_seats_taken(p_cohort uuid, p_exclude uuid DEFAULT NULL)
RETURNS integer
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT count(*)::int
    FROM public.enrollments e
   WHERE e.cohort_id = p_cohort
     AND e.id IS DISTINCT FROM p_exclude
     AND (e.payment_status IN ('free', 'paid', 'invoiced')
          OR (e.payment_status = 'pending' AND e.seat_reserved_until > now()));
$$;

REVOKE ALL ON FUNCTION public._cohort_seats_taken(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._cohort_seats_taken(uuid, uuid) TO service_role;

-- Capacity trigger: copied from 20261201110000; 'invoiced' counts as active. The webhook exception
-- still only applies to service_role + 'paid' (invoice purchases are denied when full, create_course_invoice_order
-- also checks this itself). Admin marking an invoice as paid (invoiced -> paid) takes no new seat.
CREATE OR REPLACE FUNCTION public.enforce_cohort_capacity() RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_max   integer;
  v_taken integer;
  v_course uuid;
  v_webhook boolean;
BEGIN
  -- The reservation only applies to pending; a user can never keep their own
  IF NEW.payment_status <> 'pending' THEN
    NEW.seat_reserved_until := NULL;
  END IF;

  IF NEW.payment_status NOT IN ('free', 'paid', 'invoiced') THEN
    RETURN NEW;
  END IF;

  -- A row that is already active in the same cohort takes no new seat
  IF TG_OP = 'UPDATE'
     AND OLD.cohort_id IS NOT DISTINCT FROM NEW.cohort_id
     AND OLD.payment_status IN ('free', 'paid', 'invoiced') THEN
    RETURN NEW;
  END IF;

  -- A paid row from the webhook (service_role) must never be denied
  v_webhook := NEW.payment_status = 'paid' AND coalesce(auth.role(), '') = 'service_role';

  SELECT ch.max_participants, ch.course_id INTO v_max, v_course
  FROM public.cohorts ch WHERE ch.id = NEW.cohort_id
  FOR UPDATE;

  IF v_course IS DISTINCT FROM NEW.course_id THEN
    IF v_webhook THEN
      RAISE WARNING 'Betald anmälan med omgång % som inte hör till kurs %', NEW.cohort_id, NEW.course_id;
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'Omgången hör inte till kursen.' USING ERRCODE = 'P0001', HINT = 'cohort_mismatch';
  END IF;

  IF v_max IS NULL THEN
    RETURN NEW;
  END IF;

  v_taken := public._cohort_seats_taken(NEW.cohort_id, NEW.id);

  IF v_taken >= v_max THEN
    -- A paid enrollment from the webhook must not disappear: let it through and log.
    IF v_webhook THEN
      RAISE WARNING 'Omgång % överbokad av betalning (max %, upptagna %)', NEW.cohort_id, v_max, v_taken;
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'Omgången är fullbokad.' USING ERRCODE = 'P0001', HINT = 'cohort_full';
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.enforce_cohort_capacity() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.enforce_cohort_capacity() TO service_role;

-- Reservation on card purchase (create-checkout-session, not touched here): copied from 20261201110000. An
-- active invoice enrollment ('invoiced') must not be overwritten to pending by a new card purchase (access would
-- disappear) ⇒ hint 'not_reservable', as for 'paid' and 'removed'. 'cancelled' can be bought again.
CREATE OR REPLACE FUNCTION public.reserve_cohort_seat(
  p_user uuid, p_course uuid, p_cohort uuid, p_purchase_type text, p_until timestamptz
) RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_max      integer;
  v_course   uuid;
  v_existing uuid;
  v_status   text;
  v_until    timestamptz := greatest(now() + interval '1 minute', least(coalesce(p_until, now() + interval '35 minutes'), now() + interval '120 minutes'));
BEGIN
  -- Lock order: the enrollment row FIRST, then the cohort (see 20261201110000).
  SELECT e.id, e.payment_status INTO v_existing, v_status
  FROM public.enrollments e WHERE e.user_id = p_user AND e.course_id = p_course
  FOR UPDATE;

  SELECT ch.max_participants, ch.course_id INTO v_max, v_course
  FROM public.cohorts ch WHERE ch.id = p_cohort
  FOR UPDATE;

  IF v_course IS DISTINCT FROM p_course THEN
    RAISE EXCEPTION 'Omgången hör inte till kursen.' USING ERRCODE = 'P0001', HINT = 'cohort_mismatch';
  END IF;

  IF v_status IN ('paid', 'removed', 'invoiced') THEN
    RAISE EXCEPTION 'Anmälan kan inte reserveras.' USING ERRCODE = 'P0001', HINT = 'not_reservable';
  END IF;

  IF v_max IS NOT NULL AND public._cohort_seats_taken(p_cohort, v_existing) >= v_max THEN
    RAISE EXCEPTION 'Omgången är fullbokad.' USING ERRCODE = 'P0001', HINT = 'cohort_full';
  END IF;

  IF v_existing IS NOT NULL THEN
    UPDATE public.enrollments
       SET payment_status = 'pending', purchase_type = p_purchase_type, cohort_id = p_cohort,
           seat_reserved_until = v_until
     WHERE id = v_existing;
    RETURN v_existing;
  END IF;

  INSERT INTO public.enrollments (user_id, course_id, cohort_id, payment_status, purchase_type, seat_reserved_until)
  VALUES (p_user, p_course, p_cohort, 'pending', p_purchase_type, v_until)
  RETURNING id INTO v_existing;
  RETURN v_existing;
END;
$$;

REVOKE ALL ON FUNCTION public.reserve_cohort_seat(uuid, uuid, uuid, text, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reserve_cohort_seat(uuid, uuid, uuid, text, timestamptz) TO service_role;

-- ── 10. Reminders: 'invoiced' has access and gets course emails ────────────
-- Copied from 20261129130000 with 'invoiced' added. No auth.uid() guard and no parameters
-- (cron/service_role); grants are unchanged and repeated below.
CREATE OR REPLACE FUNCTION "public"."get_drip_reminder_fixed"() RETURNS TABLE("user_id" "uuid", "module_id" "uuid", "module_title" "text", "course_id" "uuid", "course_title" "text", "course_slug" "text", "course_language" "text", "email" "text", "unsubscribe_token" "text", "unlock_at" timestamp with time zone)
    LANGUAGE "sql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
  SELECT
    e.user_id,
    m.id      AS module_id,
    m.title   AS module_title,
    c.id      AS course_id,
    c.title   AS course_title,
    c.slug    AS course_slug,
    c.language AS course_language,
    p.email,
    p.unsubscribe_token,
    m.available_from AS unlock_at
  FROM modules  m
  JOIN courses  c ON c.id         = m.course_id
  JOIN enrollments e ON e.course_id = c.id AND e.payment_status IN ('free', 'paid', 'invoiced')
  JOIN profiles p ON p.id         = e.user_id
  WHERE
    m.available_from IS NOT NULL
    AND m.send_reminder_email = true
    AND m.available_from
        BETWEEN NOW() + INTERVAL '23 hours' AND NOW() + INTERVAL '25 hours'
    AND NOT EXISTS (
      SELECT 1 FROM drip_reminder_sent s
      WHERE s.user_id = e.user_id AND s.module_id = m.id
    )
    AND p.email IS NOT NULL;
$$;

CREATE OR REPLACE FUNCTION "public"."get_drip_reminder_relative"() RETURNS TABLE("user_id" "uuid", "module_id" "uuid", "module_title" "text", "course_id" "uuid", "course_title" "text", "course_slug" "text", "course_language" "text", "email" "text", "unsubscribe_token" "text", "unlock_at" timestamp with time zone)
    LANGUAGE "sql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
  SELECT
    e.user_id,
    m.id                AS module_id,
    m.title             AS module_title,
    c.id                AS course_id,
    c.title             AS course_title,
    c.slug              AS course_slug,
    c.language          AS course_language,
    p.email,
    p.unsubscribe_token,
    CASE
      WHEN ch.drip_base = 'enrolled_at'
        THEN (e.enrolled_at + (m.available_after_days || ' days')::interval)
      ELSE
        (ch.start_date::timestamptz + (m.available_after_days || ' days')::interval)
    END AS unlock_at
  FROM enrollments e
  JOIN cohorts  ch ON ch.id        = e.cohort_id
  JOIN modules  m  ON m.course_id  = e.course_id
  JOIN courses  c  ON c.id         = m.course_id
  JOIN profiles p  ON p.id         = e.user_id
  WHERE
    m.available_after_days IS NOT NULL
    AND e.payment_status IN ('free', 'paid', 'invoiced')
    AND m.send_reminder_email = true
    AND CASE
          WHEN ch.drip_base = 'enrolled_at'
            THEN (e.enrolled_at + (m.available_after_days || ' days')::interval)
          ELSE
            (ch.start_date::timestamptz + (m.available_after_days || ' days')::interval)
        END BETWEEN NOW() + INTERVAL '23 hours' AND NOW() + INTERVAL '25 hours'
    AND NOT EXISTS (
      SELECT 1 FROM drip_reminder_sent s
      WHERE s.user_id = e.user_id AND s.module_id = m.id
    )
    AND p.email IS NOT NULL;
$$;

CREATE OR REPLACE FUNCTION "public"."get_inactivity_reminders"() RETURNS TABLE("user_id" "uuid", "course_id" "uuid", "course_title" "text", "course_slug" "text", "email" "text", "unsubscribe_token" "uuid", "last_active" timestamp with time zone, "never_started" boolean)
    LANGUAGE "sql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
  WITH enrollment_stats AS (
    SELECT e.user_id, e.course_id, e.enrolled_at,
      COUNT(DISTINCT l.id)         AS total_lessons,
      COUNT(DISTINCT lp.lesson_id) AS completed_lessons,
      MAX(lp.completed_at)         AS last_lesson_at
    FROM enrollments e
    JOIN modules m ON m.course_id = e.course_id
    JOIN lessons l ON l.module_id = m.id
    LEFT JOIN lesson_progress lp ON lp.user_id = e.user_id AND lp.lesson_id = l.id
    WHERE e.payment_status IN ('free', 'paid', 'invoiced')
    GROUP BY e.user_id, e.course_id, e.enrolled_at
  )
  SELECT es.user_id, es.course_id, c.title, c.slug, p.email, p.unsubscribe_token,
    COALESCE(es.last_lesson_at, es.enrolled_at) AS last_active,
    (es.last_lesson_at IS NULL) AS never_started
  FROM enrollment_stats es
  JOIN courses  c ON c.id = es.course_id
  JOIN profiles p ON p.id = es.user_id
  WHERE
    es.completed_lessons < es.total_lessons AND es.total_lessons > 0
    AND COALESCE(es.last_lesson_at, es.enrolled_at)
        BETWEEN NOW() - INTERVAL '8 days' AND NOW() - INTERVAL '6 days'
    AND NOT EXISTS (
      SELECT 1 FROM inactivity_reminder_sent irs
      WHERE irs.user_id = es.user_id AND irs.course_id = es.course_id
    )
    AND p.email IS NOT NULL;
$$;

REVOKE ALL ON FUNCTION public.get_drip_reminder_fixed(), public.get_drip_reminder_relative(), public.get_inactivity_reminders()
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_drip_reminder_fixed(), public.get_drip_reminder_relative(), public.get_inactivity_reminders()
  TO service_role;

-- ── 11. Admin list All users: course titles for invoice purchases too ──────
-- Exactly as in 20261203100000 (admin guard, SECURITY DEFINER, search_path) but with 'invoiced' in the course join.
CREATE OR REPLACE FUNCTION "public"."get_admin_users"() RETURNS TABLE("id" "uuid", "email" "text", "name" "text", "is_admin" boolean, "created_at" timestamp with time zone, "last_sign_in_at" timestamp with time zone, "course_titles" "text"[], "service_titles" "text"[])
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
BEGIN
  IF auth.uid() IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.profiles AS _adm
    WHERE _adm.id = auth.uid() AND _adm.is_admin = true
  ) THEN
    RAISE EXCEPTION 'Atkomst nekad: admin-behorighet kravs';
  END IF;

  RETURN QUERY
  SELECT
    p.id,
    p.email,
    p.name,
    p.is_admin,
    p.created_at,
    au.last_sign_in_at,
    COALESCE(
      ARRAY_AGG(DISTINCT c.title ORDER BY c.title) FILTER (WHERE c.title IS NOT NULL),
      ARRAY[]::text[]
    ) AS course_titles,
    COALESCE(
      ARRAY_AGG(DISTINCT s.title ORDER BY s.title) FILTER (WHERE s.title IS NOT NULL AND sp.payment_status IN ('paid', 'free', 'invoiced')),
      ARRAY[]::text[]
    ) AS service_titles
  FROM public.profiles p
  LEFT JOIN auth.users au ON au.id = p.id
  LEFT JOIN public.enrollments e ON e.user_id = p.id AND e.payment_status IN ('free', 'paid', 'invoiced')
  LEFT JOIN public.courses c ON c.id = e.course_id
  LEFT JOIN public.service_purchases sp ON sp.user_id = p.id
  LEFT JOIN public.services s ON s.id = sp.service_id
  GROUP BY p.id, p.email, p.name, p.is_admin, p.created_at, au.last_sign_in_at;
END;
$$;

REVOKE ALL ON FUNCTION "public"."get_admin_users"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."get_admin_users"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."get_admin_users"() TO "service_role";

INSERT INTO public.admin_settings (key, value) VALUES ('schema_version', '20261204100000')
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
