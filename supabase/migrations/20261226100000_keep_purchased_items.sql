-- a course or a service that has purchases cannot be deleted. Deleting a course deleted its card
-- payments (payments.course_id) and enrolments, and deleting a service deleted its purchases, including
-- invoices (service_purchases.service_id): both foreign keys cascade. They are accounting records that
-- must be kept (7 years, see 20261214100000). Decision (2026-12-25): the deletion is refused by the
-- database, for every role, and admin suggests unpublishing instead.
--
-- What stops a deletion (hint 'has_purchases'):
--  * payments that were completed or refunded, also for 0 (a 100 % coupon) and also when the account is
--    deleted (the row stays with user_id NULL),
--  * enrolments and service purchases that are paid, refunded or invoiced, also when the participant was
--    removed afterwards, for purchases that have no row in payments,
--  * every invoice order, also a cancelled one and one whose enrolment is deleted.
-- A checkout that is still open also stops it (hint 'has_open_payment'): the money can arrive after the
-- deletion. A delayed payment gets 14 days (ASYNC_PAYMENT_RESERVATION_DAYS in _shared/cohortSeats.ts) from
-- when the checkout was completed, which can be a day after it was created. 16 days from the creation
-- covers both, so an older pending row is an abandoned attempt whose expiry was never received.
-- What does not: free enrolments, and failed, expired or abandoned attempts. No money moved, so they are
-- not accounting records and go with the course as before.
--
-- No policy, grant or foreign key changes. Accounts, cohorts and modules are deleted as before.

CREATE OR REPLACE FUNCTION public.keep_purchased_item() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_open_since timestamptz := now() - interval '16 days';
  v_purchased  boolean;
  v_open       boolean;
BEGIN
  -- The course or service row is already locked, so no new purchase can refer to it. The locks below make
  -- the check wait for a payment that is being confirmed right now, instead of reading it as pending.
  IF TG_TABLE_NAME = 'courses' THEN
    PERFORM 1 FROM public.enrollments WHERE course_id = OLD.id FOR UPDATE;
    PERFORM 1 FROM public.payments    WHERE course_id = OLD.id FOR UPDATE;

    v_purchased :=
      EXISTS (SELECT 1 FROM public.payments p
               WHERE p.course_id = OLD.id AND p.status IN ('completed', 'paid', 'refunded'))
      OR EXISTS (SELECT 1 FROM public.enrollments e
                  WHERE e.course_id = OLD.id
                    AND (e.payment_status IN ('paid', 'refunded', 'invoiced')
                         OR (e.payment_status = 'removed' AND e.status_before_removal IN ('paid', 'invoiced'))))
      OR EXISTS (SELECT 1 FROM public.enrollment_invoices ei
                  WHERE ei.course_id = OLD.id
                     OR ei.enrollment_id IN (SELECT e.id FROM public.enrollments e WHERE e.course_id = OLD.id));

    v_open :=
      EXISTS (SELECT 1 FROM public.payments p
               WHERE p.course_id = OLD.id AND p.status = 'pending' AND p.created_at > v_open_since)
      OR EXISTS (SELECT 1 FROM public.enrollments e
                  WHERE e.course_id = OLD.id AND e.payment_status = 'pending' AND e.seat_reserved_until > now());
  ELSE
    PERFORM 1 FROM public.service_purchases WHERE service_id = OLD.id FOR UPDATE;
    PERFORM 1 FROM public.payments          WHERE service_id = OLD.id FOR UPDATE;

    v_purchased :=
      EXISTS (SELECT 1 FROM public.payments p
               WHERE p.service_id = OLD.id AND p.status IN ('completed', 'paid', 'refunded'))
      OR EXISTS (SELECT 1 FROM public.service_purchases sp
                  WHERE sp.service_id = OLD.id AND sp.payment_status <> 'pending');

    v_open :=
      EXISTS (SELECT 1 FROM public.payments p
               WHERE p.service_id = OLD.id AND p.status = 'pending' AND p.created_at > v_open_since)
      OR EXISTS (SELECT 1 FROM public.service_purchases sp
                  WHERE sp.service_id = OLD.id AND sp.payment_status = 'pending' AND sp.created_at > v_open_since);
  END IF;

  -- The hint is read by src/lib/purchasedItemDeletion.ts.
  IF v_purchased THEN
    RAISE EXCEPTION 'It has purchases that must be kept, so it cannot be deleted. Unpublish it instead.'
      USING ERRCODE = 'P0001', HINT = 'has_purchases';
  END IF;
  IF v_open THEN
    RAISE EXCEPTION 'A payment for it has been started and is not finished, so it cannot be deleted now.'
      USING ERRCODE = 'P0001', HINT = 'has_open_payment';
  END IF;
  RETURN OLD;
END;
$$;

REVOKE ALL ON FUNCTION public.keep_purchased_item() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.keep_purchased_item() TO service_role;

DROP TRIGGER IF EXISTS courses_keep_purchased ON public.courses;
CREATE TRIGGER courses_keep_purchased
  BEFORE DELETE ON public.courses
  FOR EACH ROW EXECUTE FUNCTION public.keep_purchased_item();

DROP TRIGGER IF EXISTS services_keep_purchased ON public.services;
CREATE TRIGGER services_keep_purchased
  BEFORE DELETE ON public.services
  FOR EACH ROW EXECUTE FUNCTION public.keep_purchased_item();

INSERT INTO public.admin_settings (key, value) VALUES ('schema_version', '20261226100000')
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
