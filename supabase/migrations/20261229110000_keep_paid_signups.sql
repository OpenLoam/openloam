-- a sign-up that belongs to a purchase cannot be removed on its own, or changed so that it no longer says
-- what the payment was for. #645 (20261227110000) stopped the deletion of an event with such sign-ups, but an admin
-- could still remove the sign-up itself, and the buyer could remove their own once the event had been made free.
--
-- 1. A purchased sign-up is kept. What counts as one is the same as in keep_purchased_item() and
--    _expired_event_signups() (src/test/retentionPurge.test.ts keeps the three in sync): refunded ones count, free and
--    donation sign-ups do not, nor do checkouts that nobody paid.
-- 2. A sign-up with a checkout that is still open is kept too, or the payment would have no row to confirm. The same
--    time limit as in keep_purchased_item(). service_role may delete it: stripe-webhook does when a checkout has
--    expired or failed.
-- 3. There is one row per person and date, so buying again after a refund reuses it. The refunded purchase is then
--    moved to earlier_purchases, and comes back if the new checkout is abandoned. The trigger does all of it, so the
--    edge functions are unchanged and see an abandoned checkout as 0 deleted rows, which they accept.
--
-- What a client may still do with a purchased sign-up: mark it as refunded; and as service_role also confirm a
-- payment, start a new checkout when no payment has arrived for the present one, and buy again after a refund.
--
-- Not stopped: the table's owner, postgres. As postgres run the cascade when an account is deleted (20261214100000),
-- the cascade from an event (which has its own trigger) and the nightly purge (SECURITY DEFINER).
-- current_user in the trigger's WHEN is the role that runs the statement, also though the function is SECURITY DEFINER.

-- ── 1. Refunded purchases of the same date, oldest first ─────────────────────
ALTER TABLE public.event_signups ADD COLUMN IF NOT EXISTS earlier_purchases jsonb;
COMMENT ON COLUMN public.event_signups.earlier_purchases IS
  'Refunded purchases that a later checkout for the same date replaced: [{stripe_session_id, amount_paid_cents, withdrawal_consent_at, withdrawal_consent_version}]. Only written by keep_purchased_signup(); values from a client are ignored.';

-- ── 2. The trigger ───────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.keep_purchased_signup() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_open_since   timestamptz := now() - interval '16 days';
  v_service      boolean := auth.role() IS NOT DISTINCT FROM 'service_role';
  v_same_place   boolean := false;
  v_same_payment boolean := false;
  v_paid         boolean;
  v_last         jsonb;
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.earlier_purchases := NULL;
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    NEW.earlier_purchases := OLD.earlier_purchases;
    v_same_place := (NEW.id, NEW.event_id, NEW.event_date, NEW.user_id)
                    IS NOT DISTINCT FROM (OLD.id, OLD.event_id, OLD.event_date, OLD.user_id);
    v_same_payment := (NEW.stripe_session_id, NEW.amount_paid_cents)
                      IS NOT DISTINCT FROM (OLD.stripe_session_id, OLD.amount_paid_cents);
    IF v_same_place AND v_same_payment AND NEW.payment_status = OLD.payment_status THEN
      RETURN NEW;
    END IF;
  END IF;

  -- The row is locked and still as in OLD.
  IF EXISTS (
    SELECT 1 FROM public.event_signups s
     WHERE s.id = OLD.id
       -- <purchased sign-up>
       AND (s.payment_status = 'refunded'
            OR s.amount_paid_cents > 0
            OR s.withdrawal_consent_at IS NOT NULL
            OR s.earlier_purchases IS NOT NULL
            OR (s.stripe_session_id IS NOT NULL AND s.payment_status <> 'pending')
            OR EXISTS (SELECT 1 FROM public.payments p
                       WHERE p.stripe_session_id = s.stripe_session_id
                         AND p.status NOT IN ('pending', 'failed', 'expired')))
       -- </purchased sign-up>
  ) THEN
    IF v_same_place AND v_same_payment AND NEW.payment_status = 'refunded' THEN RETURN NEW; END IF;

    IF v_service AND OLD.payment_status = 'pending' THEN
      -- Has the money for the present checkout arrived?
      v_paid := EXISTS (SELECT 1 FROM public.payments p
                        WHERE p.stripe_session_id = OLD.stripe_session_id
                          AND p.status NOT IN ('pending', 'failed', 'expired'));
      IF TG_OP = 'DELETE' THEN
        IF OLD.earlier_purchases IS NOT NULL AND NOT v_paid THEN
          -- Abandoned: the row goes back to the purchase it had before. Runs as postgres, so this trigger is not fired.
          v_last := OLD.earlier_purchases -> -1;
          UPDATE public.event_signups
             SET payment_status = 'refunded',
                 stripe_session_id = v_last->>'stripe_session_id',
                 amount_paid_cents = (v_last->>'amount_paid_cents')::integer,
                 withdrawal_consent_at = (v_last->>'withdrawal_consent_at')::timestamptz,
                 withdrawal_consent_version = v_last->>'withdrawal_consent_version',
                 earlier_purchases = NULLIF(OLD.earlier_purchases - (-1), '[]'::jsonb)
           WHERE id = OLD.id;
          RETURN NULL;
        END IF;
      ELSIF v_same_place AND (NEW.payment_status = 'paid'
              OR (NEW.payment_status = 'pending' AND NEW.stripe_session_id IS NOT NULL AND NOT v_paid)) THEN
        RETURN NEW;
      END IF;
    ELSIF v_service AND TG_OP = 'UPDATE' AND v_same_place AND OLD.payment_status = 'refunded'
          AND NEW.payment_status = 'pending' AND NEW.stripe_session_id IS DISTINCT FROM OLD.stripe_session_id THEN
      -- A new checkout after a refund. The consent belonged to the refunded purchase.
      NEW.earlier_purchases := COALESCE(OLD.earlier_purchases, '[]'::jsonb) || jsonb_build_array(jsonb_build_object(
        'stripe_session_id', OLD.stripe_session_id, 'amount_paid_cents', OLD.amount_paid_cents,
        'withdrawal_consent_at', OLD.withdrawal_consent_at, 'withdrawal_consent_version', OLD.withdrawal_consent_version));
      NEW.withdrawal_consent_at := NULL;
      NEW.withdrawal_consent_version := NULL;
      RETURN NEW;
    END IF;

    -- The hints are read by src/lib/signupRemoval.ts, this one also by create-event-checkout-session/records.ts.
    RAISE EXCEPTION 'The sign-up belongs to a purchase, so it must be kept.'
      USING ERRCODE = 'P0001', HINT = 'signup_purchased';
  END IF;

  -- The same as v_open for events in keep_purchased_item().
  IF OLD.payment_status = 'pending' AND NOT v_service
     AND (OLD.created_at > v_open_since
          OR EXISTS (SELECT 1 FROM public.payments p
                     WHERE p.stripe_session_id = OLD.stripe_session_id
                       AND p.status = 'pending' AND p.created_at > v_open_since)) THEN
    RAISE EXCEPTION 'A payment for the sign-up has been started and is not finished, so it must be kept for now.'
      USING ERRCODE = 'P0001', HINT = 'signup_open_payment';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$$;

REVOKE ALL ON FUNCTION public.keep_purchased_signup() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.keep_purchased_signup() TO service_role;

DROP TRIGGER IF EXISTS event_signups_keep_purchased ON public.event_signups;
CREATE TRIGGER event_signups_keep_purchased
  BEFORE INSERT OR DELETE OR UPDATE ON public.event_signups
  FOR EACH ROW WHEN (current_user <> 'postgres')
  EXECUTE FUNCTION public.keep_purchased_signup();

-- ── 3. The same rule for the event and the purge: as before plus earlier_purchases ─
-- As in 20261227110000.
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
              OR s.earlier_purchases IS NOT NULL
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

-- As in 20261225140000.
CREATE OR REPLACE FUNCTION public._expired_event_signups()
RETURNS TABLE (id uuid, is_purchase boolean, is_moved boolean)
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  -- <expired event sign-ups>
  SELECT s.id,
         (s.payment_status = 'refunded'
          OR s.amount_paid_cents > 0
          OR s.withdrawal_consent_at IS NOT NULL
          OR s.earlier_purchases IS NOT NULL
          OR (s.stripe_session_id IS NOT NULL AND s.payment_status <> 'pending')
          OR EXISTS (SELECT 1 FROM public.payments p
                     WHERE p.stripe_session_id = s.stripe_session_id
                       AND p.status NOT IN ('pending', 'failed', 'expired'))) AS is_purchase,
         COALESCE(e.event_type <> 'recurring'
                  AND (GREATEST(e.start_time, e.end_time) AT TIME ZONE 'Europe/Stockholm')::date >= cutoff.day, false) AS is_moved
  FROM public.event_signups s
  JOIN public.events e ON e.id = s.event_id
  CROSS JOIN (SELECT ((now() AT TIME ZONE 'Europe/Stockholm')::date - interval '12 months')::date AS day) AS cutoff
  WHERE s.event_date < cutoff.day
  -- </expired event sign-ups>
$$;

REVOKE ALL ON FUNCTION public._expired_event_signups() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._expired_event_signups() TO service_role;

INSERT INTO public.admin_settings (key, value) VALUES ('schema_version', '20261229110000')
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
