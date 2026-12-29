-- a course invoice must survive its enrolment. enrollment_invoices had ON DELETE CASCADE to
-- enrollments, so deleting an account (delete-account and delete_user) or a course deleted the invoice
-- details of a company's purchase, although they are accounting records (kept for 7 years, like
-- payments and service_purchases since 20261214100000).
--
--  * enrollment_invoices no longer has a foreign key to enrollments. When an enrolment is deleted, in
--    whatever way, a trigger copies what only the enrolment knew (status, purchase type, currency, paid
--    amount and date, course title) to the invoice and sets detached_at. While detached_at is NULL the
--    enrolment is still the only source for those values, so nothing is stored or counted twice.
--  * enrollment_id stays the primary key and is still the id the admin RPCs take. For a detached invoice
--    it is only an id: the row it pointed to, and with it the link to the person, is gone.
--  * user_id is only set when the enrolment is deleted while the account remains (the course was deleted).
--    ON DELETE SET NULL removes it with the account, as on service_purchases.
--  * Without an account the invoice email and the reference (often a person's name) are cleared. The
--    company name, registration number, address, invoice number, dates, amounts and tax are kept.
--  * Admin reads and handles detached invoices as before: the same policy, view and RPCs.
--
-- Existing invoices are not changed: the new columns are NULL on every row. Safe to run before or after
-- the frontend and the edge functions are deployed; neither depends on the new columns.

-- ── 1. Columns ───────────────────────────────────────────────────────────────
ALTER TABLE public.enrollment_invoices
  ADD COLUMN IF NOT EXISTS detached_at       timestamptz,
  ADD COLUMN IF NOT EXISTS user_id           uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS course_id         uuid REFERENCES public.courses(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS course_title      text,
  ADD COLUMN IF NOT EXISTS purchase_type     text,
  ADD COLUMN IF NOT EXISTS payment_status    text,
  ADD COLUMN IF NOT EXISTS currency_paid     text,
  ADD COLUMN IF NOT EXISTS paid_at           timestamptz,
  ADD COLUMN IF NOT EXISTS amount_paid_cents integer;

COMMENT ON COLUMN public.enrollment_invoices.detached_at IS
  'Set when the enrolment was deleted (#591). NULL = the enrolment exists and is the source of user, course, status and payment; the columns after this one are then unused.';

-- Without indexes ON DELETE SET NULL scans the whole table per deleted account or course.
CREATE INDEX IF NOT EXISTS idx_enrollment_invoices_user_id
  ON public.enrollment_invoices (user_id) WHERE user_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_enrollment_invoices_course_id
  ON public.enrollment_invoices (course_id) WHERE course_id IS NOT NULL;

-- The email is still required while the enrolment exists.
ALTER TABLE public.enrollment_invoices ALTER COLUMN invoice_email DROP NOT NULL;
ALTER TABLE public.enrollment_invoices DROP CONSTRAINT IF EXISTS enrollment_invoices_email_check;
ALTER TABLE public.enrollment_invoices ADD CONSTRAINT enrollment_invoices_email_check
  CHECK (invoice_email IS NOT NULL OR detached_at IS NOT NULL);

-- ── 2. Snapshot when the enrolment is deleted ────────────────────────────────
-- An error here stops the deletion on purpose: an accounting record must not disappear silently.
CREATE OR REPLACE FUNCTION public.detach_enrollment_invoice() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  UPDATE public.enrollment_invoices ei
     SET detached_at       = now(),
         -- NULL when the account or the course is what is being deleted.
         user_id           = (SELECT u.id FROM auth.users u WHERE u.id = OLD.user_id),
         course_id         = (SELECT c.id FROM public.courses c WHERE c.id = OLD.course_id),
         course_title      = COALESCE((SELECT c.title FROM public.courses c WHERE c.id = OLD.course_id), ei.course_title),
         purchase_type     = OLD.purchase_type,
         -- The same rules as the live rows in the view invoice_orders.
         payment_status    = CASE WHEN ei.cancelled_at IS NOT NULL THEN 'cancelled'
                                  WHEN OLD.payment_status = 'removed' THEN OLD.status_before_removal
                                  ELSE OLD.payment_status END,
         currency_paid     = OLD.currency_paid,
         paid_at           = CASE WHEN ei.cancelled_at IS NULL THEN OLD.paid_at END,
         amount_paid_cents = CASE WHEN ei.cancelled_at IS NULL THEN OLD.amount_paid_cents END
   WHERE ei.enrollment_id = OLD.id;
  RETURN NULL;
END;
$$;

-- When a course is deleted its row is already gone when the enrolments go, so the title is saved first.
CREATE OR REPLACE FUNCTION public.keep_course_title_on_invoices() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  UPDATE public.enrollment_invoices ei
     SET course_title = OLD.title
    FROM public.enrollments e
   WHERE e.id = ei.enrollment_id AND e.course_id = OLD.id;
  RETURN OLD;
END;
$$;

-- No account: no email or reference. Runs both when an enrolment goes with its account and when
-- ON DELETE SET NULL clears user_id on an invoice whose course was deleted earlier.
CREATE OR REPLACE FUNCTION public.clear_detached_invoice_contact() RETURNS trigger
LANGUAGE plpgsql SET search_path = public
AS $$
BEGIN
  IF NEW.detached_at IS NOT NULL AND NEW.user_id IS NULL THEN
    NEW.invoice_email := NULL;
    NEW.invoice_reference := NULL;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.detach_enrollment_invoice()      FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.keep_course_title_on_invoices()  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.clear_detached_invoice_contact() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.detach_enrollment_invoice()      TO service_role;
GRANT EXECUTE ON FUNCTION public.keep_course_title_on_invoices()  TO service_role;
GRANT EXECUTE ON FUNCTION public.clear_detached_invoice_contact() TO service_role;

DROP TRIGGER IF EXISTS enrollments_detach_invoice ON public.enrollments;
CREATE TRIGGER enrollments_detach_invoice
  AFTER DELETE ON public.enrollments
  FOR EACH ROW EXECUTE FUNCTION public.detach_enrollment_invoice();

DROP TRIGGER IF EXISTS courses_keep_title_on_invoices ON public.courses;
CREATE TRIGGER courses_keep_title_on_invoices
  BEFORE DELETE ON public.courses
  FOR EACH ROW EXECUTE FUNCTION public.keep_course_title_on_invoices();

DROP TRIGGER IF EXISTS enrollment_invoices_clear_contact ON public.enrollment_invoices;
CREATE TRIGGER enrollment_invoices_clear_contact
  BEFORE UPDATE ON public.enrollment_invoices
  FOR EACH ROW EXECUTE FUNCTION public.clear_detached_invoice_contact();

-- Last, when the triggers are in place: the invoice no longer disappears with the enrolment.
ALTER TABLE public.enrollment_invoices DROP CONSTRAINT IF EXISTS enrollment_invoices_enrollment_id_fkey;

-- ── 3. The view invoice_orders: detached course invoices too ─────────────────
-- Copied from 20261212120000 (same columns in the same order, security_invoker); only the course part
-- is changed. Each invoice is still one row in enrollment_invoices, so it can never be listed twice.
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
    CASE WHEN ei.cancelled_at IS NULL THEN e.paid_at END,
    CASE WHEN ei.cancelled_at IS NULL THEN e.amount_paid_cents END,
    c.title,
    NULL::integer
  FROM public.enrollment_invoices ei
  JOIN public.enrollments e ON e.id = ei.enrollment_id
  JOIN public.courses c ON c.id = e.course_id
  WHERE ei.detached_at IS NULL
  UNION ALL
  -- The enrolment is deleted: everything comes from the invoice's own snapshot.
  SELECT
    'course'::text,
    ei.purchase_type,
    ei.enrollment_id,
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

-- ── 4. Admin RPCs: also for detached invoices ────────────────────────────────
-- Copied from 20261204100000 (sent, paid) and 20261207120000 (cancel) with the admin guard. The live
-- enrolment is tried first, then the detached invoice, so a deletion in between is handled too.
CREATE OR REPLACE FUNCTION public.mark_course_invoice_sent(
  p_enrollment_id uuid, p_invoice_number text DEFAULT NULL, p_sent_at date DEFAULT NULL
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;
  UPDATE public.enrollment_invoices ei
     SET invoice_number  = NULLIF(btrim(p_invoice_number), ''),
         invoice_sent_at = COALESCE(p_sent_at, current_date)
   WHERE ei.enrollment_id = p_enrollment_id
     AND (
       EXISTS (
         SELECT 1 FROM public.enrollments e
          WHERE e.id = p_enrollment_id
            AND (e.payment_status = 'invoiced' OR (e.payment_status = 'removed' AND e.status_before_removal = 'invoiced'))
       )
       OR (ei.detached_at IS NOT NULL AND ei.payment_status = 'invoiced' AND ei.cancelled_at IS NULL)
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
  UPDATE public.enrollments e
     SET payment_status        = CASE WHEN e.payment_status = 'removed' THEN e.payment_status ELSE 'paid' END,
         status_before_removal = CASE WHEN e.payment_status = 'removed' THEN 'paid' ELSE e.status_before_removal END,
         paid_at               = now(),
         amount_paid_cents     = ei.net_amount_cents + ei.tax_amount_cents
    FROM public.enrollment_invoices ei
   WHERE e.id = p_enrollment_id
     AND ei.enrollment_id = e.id
     AND (e.payment_status = 'invoiced' OR (e.payment_status = 'removed' AND e.status_before_removal = 'invoiced'));
  IF FOUND THEN
    RETURN;
  END IF;
  UPDATE public.enrollment_invoices
     SET payment_status    = 'paid',
         paid_at           = now(),
         amount_paid_cents = net_amount_cents + tax_amount_cents
   WHERE enrollment_id = p_enrollment_id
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
  v_code text;
  v_coupon_id uuid;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;
  UPDATE public.enrollments e
     SET payment_status = 'cancelled', removed_at = NULL, removed_by = NULL, status_before_removal = NULL,
         seat_reserved_until = NULL
   WHERE e.id = p_enrollment_id
     AND (e.payment_status = 'invoiced' OR (e.payment_status = 'removed' AND e.status_before_removal = 'invoiced'));
  IF FOUND THEN
    UPDATE public.enrollment_invoices SET cancelled_at = now()
     WHERE enrollment_id = p_enrollment_id
    RETURNING coupon_code, coupon_id INTO v_code, v_coupon_id;
  ELSE
    UPDATE public.enrollment_invoices SET payment_status = 'cancelled', cancelled_at = now()
     WHERE enrollment_id = p_enrollment_id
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

INSERT INTO public.admin_settings (key, value) VALUES ('schema_version', '20261225130000')
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
