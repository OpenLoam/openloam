-- a new order must not overwrite a cancelled course invoice. An enrolment is one row per person and
-- course and is reused when the person buys again, and enrollment_invoices had one row per enrolment, so the
-- cancelled invoice and its number were replaced by the new order. A card purchase after the cancellation did
-- not delete it, but changed its currency and purchase type in the list, since they came from the enrolment.
-- Services are not affected: every order is a row of its own in service_purchases.
--
--  * A course invoice has its own id. Existing invoices, and the first one of each enrolment, have the
--    enrolment's id, so an open admin page and a frontend from before this migration keep working. Later
--    invoices of the same enrolment get a new id. The view invoice_orders returns this id.
--  * A cancelled invoice is detached (detached_at, 20261225130000) when it is cancelled, not only when the
--    enrolment is deleted: it keeps its own course, purchase type and currency, and nothing that happens to
--    the enrolment later changes it. At most one invoice per enrolment is not detached.
--  * The admin RPCs take the invoice's id. The parameter is still called p_enrollment_id, since the deployed
--    frontend sends that name. A cancelled invoice can never be handled again, and a click on it never
--    reaches the invoice of a later order.
--  * Every cancelled invoice is kept, also one that never got a number. The number is optional when an
--    invoice is marked as sent, so its absence does not show that nothing was sent, and services do the same.
--    An order that is taken back at once (coupon limit) was never confirmed to anyone: create-invoice-order
--    deletes that one, as it does for services.
--  * Without an account the email and the reference are cleared on the cancelled invoices too (the existing
--    trigger enrollment_invoices_clear_contact).
--
-- Invoices that were overwritten before this migration cannot be recovered.
-- No policy or grant changes. Run it after the edge functions are deployed: the older create-invoice-order
-- writes the coupon to every invoice of the enrolment, and when it takes an order back it also overwrites
-- cancelled_at on the earlier ones. The new one also works before the migration.

-- ── 1. The invoice's own id ──────────────────────────────────────────────────
ALTER TABLE public.enrollment_invoices ADD COLUMN IF NOT EXISTS id uuid;
UPDATE public.enrollment_invoices SET id = enrollment_id WHERE id IS NULL;
ALTER TABLE public.enrollment_invoices ALTER COLUMN id SET DEFAULT gen_random_uuid();
ALTER TABLE public.enrollment_invoices DROP CONSTRAINT IF EXISTS enrollment_invoices_pkey;
ALTER TABLE public.enrollment_invoices ADD CONSTRAINT enrollment_invoices_pkey PRIMARY KEY (id);

-- Also the index for finding the enrolment's current invoice.
CREATE UNIQUE INDEX IF NOT EXISTS enrollment_invoices_one_live_idx
  ON public.enrollment_invoices (enrollment_id) WHERE detached_at IS NULL;

COMMENT ON COLUMN public.enrollment_invoices.id IS
  'The invoice (#625), used by the view invoice_orders and the admin RPCs. The first invoice of an enrolment has the enrolment''s id.';
COMMENT ON COLUMN public.enrollment_invoices.detached_at IS
  'Set when the invoice was cancelled (#625) or the enrolment was deleted (#591). NULL = the enrolment is the source of user, course, status and payment; the columns user_id to amount_paid_cents are then unused. At most one row per enrolment has NULL.';

-- ── 2. Snapshot: the invoice stands on its own ───────────────────────────────
-- Internal. p_enrollment is a row of enrollments (a parameter of that type would make the function a column of the
-- table in the REST API). The body is the UPDATE from detach_enrollment_invoice() (20261225130000); only an invoice that is
-- not already detached is touched.
CREATE OR REPLACE FUNCTION public._detach_course_invoice(p_enrollment record) RETURNS void
LANGUAGE plpgsql SET search_path = public
AS $$
BEGIN
  UPDATE public.enrollment_invoices ei
     SET detached_at       = now(),
         -- NULL when the account or the course is what is being deleted.
         user_id           = (SELECT u.id FROM auth.users u WHERE u.id = p_enrollment.user_id),
         course_id         = (SELECT c.id FROM public.courses c WHERE c.id = p_enrollment.course_id),
         course_title      = COALESCE((SELECT c.title FROM public.courses c WHERE c.id = p_enrollment.course_id), ei.course_title),
         purchase_type     = p_enrollment.purchase_type,
         -- The same rules as the live rows in the view invoice_orders.
         payment_status    = CASE WHEN ei.cancelled_at IS NOT NULL THEN 'cancelled'
                                  WHEN p_enrollment.payment_status = 'removed' THEN p_enrollment.status_before_removal
                                  ELSE p_enrollment.payment_status END,
         currency_paid     = p_enrollment.currency_paid,
         paid_at           = CASE WHEN ei.cancelled_at IS NULL THEN p_enrollment.paid_at END,
         amount_paid_cents = CASE WHEN ei.cancelled_at IS NULL THEN p_enrollment.amount_paid_cents END
   WHERE ei.enrollment_id = p_enrollment.id AND ei.detached_at IS NULL;
END;
$$;

-- An error here stops the deletion on purpose: an accounting record must not disappear silently.
CREATE OR REPLACE FUNCTION public.detach_enrollment_invoice() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  PERFORM public._detach_course_invoice(OLD);
  RETURN NULL;
END;
$$;

-- As before, but a detached invoice keeps the title it was saved with.
CREATE OR REPLACE FUNCTION public.keep_course_title_on_invoices() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  UPDATE public.enrollment_invoices ei
     SET course_title = OLD.title
    FROM public.enrollments e
   WHERE e.id = ei.enrollment_id AND e.course_id = OLD.id AND ei.detached_at IS NULL;
  RETURN OLD;
END;
$$;

REVOKE ALL ON FUNCTION public._detach_course_invoice(record) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.detach_enrollment_invoice()                FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.keep_course_title_on_invoices()            FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._detach_course_invoice(record) TO service_role;
GRANT EXECUTE ON FUNCTION public.detach_enrollment_invoice()                TO service_role;
GRANT EXECUTE ON FUNCTION public.keep_course_title_on_invoices()            TO service_role;

-- Invoices cancelled before this migration. If the course was bought by card afterwards, currency and
-- purchase type come from that purchase, as the list showed them until now: the original values are gone.
SELECT public._detach_course_invoice(e)
  FROM public.enrollments e
  JOIN public.enrollment_invoices ei ON ei.enrollment_id = e.id
 WHERE ei.cancelled_at IS NOT NULL AND ei.detached_at IS NULL;

-- ── 3. The view invoice_orders: the invoice's id ─────────────────────────────
-- Copied from 20261225130000 (same columns in the same order, security_invoker); only the id of the two
-- course parts is changed.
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
    s.title AS item_title,
    NULL::integer AS fee_count
  FROM public.service_purchases sp
  LEFT JOIN public.services s ON s.id = sp.service_id
  WHERE sp.invoice_company_name IS NOT NULL
  UNION ALL
  SELECT
    'course'::text,
    e.purchase_type,
    ei.id,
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
    CASE WHEN ei.cancelled_at IS NULL THEN e.paid_at END,
    CASE WHEN ei.cancelled_at IS NULL THEN e.amount_paid_cents END,
    c.title,
    NULL::integer
  FROM public.enrollment_invoices ei
  JOIN public.enrollments e ON e.id = ei.enrollment_id
  JOIN public.courses c ON c.id = e.course_id
  WHERE ei.detached_at IS NULL
  UNION ALL
  -- Cancelled, or the enrolment is deleted: everything comes from the invoice's own snapshot.
  SELECT
    'course'::text,
    ei.purchase_type,
    ei.id,
    ei.user_id,
    ei.course_id,
    ei.created_at,
    CASE WHEN ei.cancelled_at IS NOT NULL THEN 'cancelled' ELSE ei.payment_status END,
    ei.currency_paid,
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
    ei.paid_at,
    ei.amount_paid_cents,
    ei.course_title,
    NULL::integer
  FROM public.enrollment_invoices ei
  WHERE ei.detached_at IS NOT NULL
  UNION ALL
  SELECT
    'instructor_fee'::text,
    'instructor_fee'::text,
    st.id,
    st.instructor_id,
    NULL::uuid,
    st.created_at,
    st.status,
    st.currency,
    st.invoice_company_name,
    st.invoice_org_nr,
    st.invoice_address,
    st.invoice_email,
    st.invoice_reference,
    st.invoice_number,
    st.invoice_sent_at,
    st.net_amount_cents,
    st.tax_rate,
    st.tax_amount_cents,
    st.tax_name,
    NULL::text,
    0,
    st.paid_at,
    st.amount_paid_cents,
    NULL::text,
    st.fee_count
  FROM public.instructor_statements st
  WHERE st.payment_method = 'invoice';

REVOKE ALL ON TABLE public.invoice_orders FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.invoice_orders TO authenticated, service_role;

-- ── 4. A new order: a new invoice ────────────────────────────────────────────
-- Copied from 20261207120000 with checks and locks. Changed: an INSERT instead of an upsert, after an
-- invoice that still follows the enrolment has been detached.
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
    -- A cancelled invoice already stands on its own. This is for one that still follows the enrolment, for
    -- example marked as cancelled by an older version of create-invoice-order: it must not be overwritten.
    PERFORM public._detach_course_invoice(e) FROM public.enrollments e WHERE e.id = v_existing;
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
    id, enrollment_id, invoice_company_name, invoice_org_nr, invoice_address, invoice_email, invoice_reference,
    invoice_country, net_amount_cents, tax_rate, tax_amount_cents, tax_name, coupon_code, discount_cents
  ) VALUES (
    CASE WHEN EXISTS (SELECT 1 FROM public.enrollment_invoices ei WHERE ei.id = v_id) THEN gen_random_uuid() ELSE v_id END,
    v_id, p_company_name, p_org_nr, p_address, p_email, p_reference,
    p_country, p_net_cents, p_tax_rate, p_tax_cents, p_tax_name, p_coupon_code, p_discount_cents
  );

  RETURN v_id;
END;
$$;

REVOKE ALL ON FUNCTION public.create_course_invoice_order(uuid, uuid, uuid, text, text, text, text, text, text, text, text, integer, numeric, integer, text, text, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_course_invoice_order(uuid, uuid, uuid, text, text, text, text, text, text, text, text, integer, numeric, integer, text, text, integer) TO service_role;

-- ── 5. Admin RPCs: the invoice's id ──────────────────────────────────────────
-- Copied from 20261225130000 with the admin guard. The enrolment is locked first, so that a cancellation or
-- a new order at the same moment is finished before the invoice is read.
CREATE OR REPLACE FUNCTION public.mark_course_invoice_sent(
  p_enrollment_id uuid, p_invoice_number text DEFAULT NULL, p_sent_at date DEFAULT NULL
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;
  PERFORM 1 FROM public.enrollments e
    WHERE e.id = (SELECT ei.enrollment_id FROM public.enrollment_invoices ei WHERE ei.id = p_enrollment_id)
    FOR UPDATE;
  UPDATE public.enrollment_invoices ei
     SET invoice_number  = NULLIF(btrim(p_invoice_number), ''),
         invoice_sent_at = COALESCE(p_sent_at, current_date)
   WHERE ei.id = p_enrollment_id
     AND ei.cancelled_at IS NULL
     AND (
       (ei.detached_at IS NULL AND EXISTS (
         SELECT 1 FROM public.enrollments e
          WHERE e.id = ei.enrollment_id
            AND (e.payment_status = 'invoiced' OR (e.payment_status = 'removed' AND e.status_before_removal = 'invoiced'))
       ))
       OR (ei.detached_at IS NOT NULL AND ei.payment_status = 'invoiced')
     );
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Fakturabeställningen finns inte eller är inte obetald' USING ERRCODE = 'P0002';
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.mark_course_invoice_paid(p_enrollment_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;
  PERFORM 1 FROM public.enrollments e
    WHERE e.id = (SELECT ei.enrollment_id FROM public.enrollment_invoices ei WHERE ei.id = p_enrollment_id)
    FOR UPDATE;
  UPDATE public.enrollments e
     SET payment_status        = CASE WHEN e.payment_status = 'removed' THEN e.payment_status ELSE 'paid' END,
         status_before_removal = CASE WHEN e.payment_status = 'removed' THEN 'paid' ELSE e.status_before_removal END,
         paid_at               = now(),
         amount_paid_cents     = ei.net_amount_cents + ei.tax_amount_cents
    FROM public.enrollment_invoices ei
   WHERE ei.id = p_enrollment_id
     AND ei.enrollment_id = e.id
     AND ei.detached_at IS NULL AND ei.cancelled_at IS NULL
     AND (e.payment_status = 'invoiced' OR (e.payment_status = 'removed' AND e.status_before_removal = 'invoiced'));
  IF FOUND THEN
    RETURN;
  END IF;
  UPDATE public.enrollment_invoices
     SET payment_status    = 'paid',
         paid_at           = now(),
         amount_paid_cents = net_amount_cents + tax_amount_cents
   WHERE id = p_enrollment_id
     AND detached_at IS NOT NULL AND payment_status = 'invoiced' AND cancelled_at IS NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Fakturabeställningen finns inte eller är inte obetald' USING ERRCODE = 'P0002';
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.cancel_course_invoice(p_enrollment_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_enrollment public.enrollments;
  v_code text;
  v_coupon_id uuid;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;
  -- Detaching checks the foreign key to the course. It is locked before the enrolment, the order in which deleting
  -- a course takes them, so that they don't end in a deadlock. The account is not locked here: that needs UPDATE
  -- rights on auth.users. If the account is deleted at the same moment, Postgres may stop one of the two with an
  -- error; nothing is lost, and it can be done again.
  PERFORM 1 FROM public.courses c
    WHERE c.id = (SELECT e.course_id FROM public.enrollment_invoices ei JOIN public.enrollments e ON e.id = ei.enrollment_id
                   WHERE ei.id = p_enrollment_id)
    FOR KEY SHARE;
  SELECT e.* INTO v_enrollment FROM public.enrollments e
   WHERE e.id = (SELECT ei.enrollment_id FROM public.enrollment_invoices ei WHERE ei.id = p_enrollment_id)
     FOR UPDATE;
  UPDATE public.enrollment_invoices ei
     SET cancelled_at = now()
   WHERE ei.id = p_enrollment_id
     AND ei.detached_at IS NULL AND ei.cancelled_at IS NULL
     AND (v_enrollment.payment_status = 'invoiced'
          OR (v_enrollment.payment_status = 'removed' AND v_enrollment.status_before_removal = 'invoiced'))
  RETURNING coupon_code, coupon_id INTO v_code, v_coupon_id;
  IF FOUND THEN
    PERFORM public._detach_course_invoice(v_enrollment);
    UPDATE public.enrollments
       SET payment_status = 'cancelled', removed_at = NULL, removed_by = NULL, status_before_removal = NULL,
           seat_reserved_until = NULL
     WHERE id = v_enrollment.id;
  ELSE
    UPDATE public.enrollment_invoices SET payment_status = 'cancelled', cancelled_at = now()
     WHERE id = p_enrollment_id
       AND detached_at IS NOT NULL AND payment_status = 'invoiced' AND cancelled_at IS NULL
    RETURNING coupon_code, coupon_id INTO v_code, v_coupon_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Fakturabeställningen finns inte eller är inte obetald' USING ERRCODE = 'P0002';
    END IF;
  END IF;
  -- The coupon the order used up is released.
  IF v_coupon_id IS NOT NULL THEN
    PERFORM public._decrement_coupon_uses_by_id(v_coupon_id);
  ELSIF v_code IS NOT NULL THEN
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

INSERT INTO public.admin_settings (key, value) VALUES ('schema_version', '20261226130000')
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
