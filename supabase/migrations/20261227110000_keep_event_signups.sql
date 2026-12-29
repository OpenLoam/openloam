-- an event that has paid or refunded sign-ups cannot be deleted, like courses and services (#618,
-- 20261226100000). Deleting an event deleted its sign-ups (event_signups.event_id cascades), and a sign-up is
-- the only place that says which event and date a payment was for: payments has neither.
--
-- What stops the deletion of an event:
--  * has_purchases: a sign-up that belongs to a purchase. The same rule as in the purge
--    (_expired_event_signups(), 20261225140000; src/test/retentionPurge.test.ts keeps them in sync), so what the
--    purge keeps also keeps its event. When the purge of purchase records has deleted the sign-ups, the
--    event can be deleted.
--  * has_open_payment: a checkout started less than 16 days ago (see 20261226100000 for the time). A sign-up
--    keeps its created_at when the same person tries again, so the time of the latest payment counts too.
-- What does not: free sign-ups, also for events with a voluntary donation. The donation is made through the
-- organizer's own link and is not recorded here. Nor abandoned attempts. They go with the event as before.
--
-- An account that is deleted still takes its sign-ups with it (20261214100000).

-- ── 1. The trigger function: as in 20261226100000 plus the branch for events ─
CREATE OR REPLACE FUNCTION public.keep_purchased_item() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_open_since timestamptz := now() - interval '16 days';
  v_purchased  boolean;
  v_open       boolean;
BEGIN
  -- The course, service or event row is already locked, so no new purchase can refer to it. The locks below make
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
  ELSIF TG_TABLE_NAME = 'services' THEN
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
  ELSIF TG_TABLE_NAME = 'events' THEN
    -- payments has no event: the Stripe session is what connects them.
    PERFORM 1 FROM public.event_signups WHERE event_id = OLD.id FOR UPDATE;
    PERFORM 1 FROM public.payments
      WHERE stripe_session_id IN (SELECT s.stripe_session_id FROM public.event_signups s WHERE s.event_id = OLD.id) FOR UPDATE;

    v_purchased := EXISTS (
      SELECT 1 FROM public.event_signups s
       WHERE s.event_id = OLD.id
         -- <purchased sign-up>
         AND (s.payment_status = 'refunded'
              OR s.amount_paid_cents > 0
              OR s.withdrawal_consent_at IS NOT NULL
              OR (s.stripe_session_id IS NOT NULL AND s.payment_status <> 'pending')
              OR EXISTS (SELECT 1 FROM public.payments p
                         WHERE p.stripe_session_id = s.stripe_session_id
                           AND p.status NOT IN ('pending', 'failed', 'expired')))
         -- </purchased sign-up>
    );

    v_open := EXISTS (
      SELECT 1 FROM public.event_signups s
       WHERE s.event_id = OLD.id AND s.payment_status = 'pending'
         AND (s.created_at > v_open_since
              OR EXISTS (SELECT 1 FROM public.payments p
                         WHERE p.stripe_session_id = s.stripe_session_id
                           AND p.status = 'pending' AND p.created_at > v_open_since)));
  ELSE
    RAISE EXCEPTION 'keep_purchased_item() does not know the table %', TG_TABLE_NAME;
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

DROP TRIGGER IF EXISTS events_keep_purchased ON public.events;
CREATE TRIGGER events_keep_purchased
  BEFORE DELETE ON public.events
  FOR EACH ROW EXECUTE FUNCTION public.keep_purchased_item();

-- ── 2. A participant cannot make their own sign-up look like a purchase ──────
-- The policy for free events left payment_status open, so anyone could sign up as 'pending' or 'refunded' and
-- thereby stop the event from being deleted. The site never sends it: the column's default is 'paid'.
DROP POLICY IF EXISTS "Användare anmäler sig till gratisträffar" ON public.event_signups;
CREATE POLICY "Användare anmäler sig till gratisträffar" ON public.event_signups
  FOR INSERT TO authenticated
  WITH CHECK (
    (SELECT auth.uid()) = user_id
    AND payment_status = 'paid'
    AND amount_paid_cents = 0
    AND stripe_session_id IS NULL
    AND EXISTS (
      SELECT 1 FROM public.events e
      WHERE e.id = event_signups.event_id
        AND e.is_published = true
        AND e.price_type IN ('free', 'donation')
    )
  );

INSERT INTO public.admin_settings (key, value) VALUES ('schema_version', '20261227110000')
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
