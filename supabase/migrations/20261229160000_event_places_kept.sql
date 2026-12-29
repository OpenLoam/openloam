-- a buyer keeps the place they have paid for, and a refunded buyer can sign up again.
--
-- 1. #709: a delayed payment can arrive when its sign-up has been deleted. stripe-webhook then creates the sign-up
--    again (fulfil.ts, claimEventSignup), and the limit on participants and the event's dates must not stop it.
-- 2. #711: there is one sign-up per person and date, so a refunded buyer could not sign up when the event had been
--    made free. sign_up_again() makes the row a free sign-up and moves the refunded purchase to earlier_purchases,
--    as a new checkout does (20261229110000). It comes back when the free sign-up is cancelled.

-- ── 1. The limit does not apply to a place that is already paid for ──────────
-- As in 20261228110000 plus the paragraph "Paid already".
CREATE OR REPLACE FUNCTION public.enforce_event_capacity() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_event public.events;
  v_last  date;
  v_count int;
BEGIN
  SELECT * INTO v_event
  FROM public.events WHERE id = NEW.event_id
  FOR UPDATE;

  -- Paid already (stripe-webhook): the place is given also when the event is full or has been held. Admin sees it
  -- among the sign-ups. As for courses, enforce_cohort_capacity().
  IF auth.role() = 'service_role' AND NEW.payment_status = 'paid' AND NEW.stripe_session_id IS NOT NULL THEN
    RETURN NEW;
  END IF;

  -- Recurring series that has ended: no signups after the last occurrence
  IF v_event.event_type = 'recurring' THEN
    v_last := public.event_last_date(v_event);
    IF v_last IS NOT NULL AND NEW.event_date > v_last THEN
      RAISE EXCEPTION 'Träffserien har avslutats.' USING ERRCODE = 'P0001', HINT = 'event_ended';
    END IF;
  END IF;

  -- Participants, directly or through the checkout. Admin may add someone afterwards.
  IF auth.role() IN ('anon', 'authenticated', 'service_role') AND NOT public.is_admin() THEN
    IF NOT public.event_is_held_on(v_event, NEW.event_date) THEN
      RAISE EXCEPTION 'The event is not held on that date.' USING ERRCODE = 'P0001', HINT = 'event_date_invalid';
    END IF;
    IF NEW.event_date < (now() AT TIME ZONE 'Europe/Stockholm')::date THEN
      RAISE EXCEPTION 'The event has been held.' USING ERRCODE = 'P0001', HINT = 'event_ended';
    END IF;
  END IF;

  IF v_event.max_participants IS NULL THEN
    RETURN NEW;
  END IF;

  -- An existing row for the same user (e.g. upsert from checkout) takes no new seat
  IF EXISTS (
    SELECT 1 FROM public.event_signups
    WHERE event_id = NEW.event_id AND event_date = NEW.event_date AND user_id = NEW.user_id
  ) THEN
    RETURN NEW;
  END IF;

  SELECT count(*) INTO v_count
  FROM public.event_signups
  WHERE event_id = NEW.event_id
    AND event_date = NEW.event_date
    AND payment_status = 'paid';

  IF v_count >= v_event.max_participants THEN
    RAISE EXCEPTION 'Träffen är fullbokad.' USING ERRCODE = 'P0001', HINT = 'event_full';
  END IF;

  RETURN NEW;
END;
$$;

-- ── 2. Cancelling the free sign-up gives the refunded purchase back ──────────
-- As in 20261229110000 plus v_free and created_at.
CREATE OR REPLACE FUNCTION public.keep_purchased_signup() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_open_since   timestamptz := now() - interval '16 days';
  v_service      boolean := auth.role() IS NOT DISTINCT FROM 'service_role';
  v_same_place   boolean := false;
  v_same_payment boolean := false;
  v_paid         boolean;
  -- A place taken for free by a buyer who had been refunded: sign_up_again().
  v_free         boolean := false;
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

    v_free := OLD.payment_status = 'paid' AND OLD.stripe_session_id IS NULL AND OLD.amount_paid_cents = 0
              AND OLD.withdrawal_consent_at IS NULL AND OLD.earlier_purchases IS NOT NULL;

    IF (v_service AND OLD.payment_status = 'pending') OR v_free THEN
      -- Has the money for the present checkout arrived?
      v_paid := EXISTS (SELECT 1 FROM public.payments p
                        WHERE p.stripe_session_id = OLD.stripe_session_id
                          AND p.status NOT IN ('pending', 'failed', 'expired'));
      IF TG_OP = 'DELETE' THEN
        IF OLD.earlier_purchases IS NOT NULL AND NOT v_paid THEN
          -- Abandoned, or cancelled: the row goes back to the purchase it had before. Runs as postgres, so this trigger is not fired.
          v_last := OLD.earlier_purchases -> -1;
          UPDATE public.event_signups
             SET payment_status = 'refunded',
                 stripe_session_id = v_last->>'stripe_session_id',
                 amount_paid_cents = (v_last->>'amount_paid_cents')::integer,
                 withdrawal_consent_at = (v_last->>'withdrawal_consent_at')::timestamptz,
                 withdrawal_consent_version = v_last->>'withdrawal_consent_version',
                 created_at = COALESCE((v_last->>'created_at')::timestamptz, created_at),
                 earlier_purchases = NULLIF(OLD.earlier_purchases - (-1), '[]'::jsonb)
           WHERE id = OLD.id;
          RETURN NULL;
        END IF;
      ELSIF v_free THEN
        -- A delayed payment has arrived after all.
        IF v_service AND v_same_place AND NEW.payment_status = 'paid' AND NEW.stripe_session_id IS NOT NULL THEN RETURN NEW; END IF;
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

COMMENT ON COLUMN public.event_signups.earlier_purchases IS
  'Refunded purchases that a later checkout or free sign-up for the same date replaced: [{stripe_session_id, amount_paid_cents, withdrawal_consent_at, withdrawal_consent_version, created_at (only after a free sign-up)}]. Only written by keep_purchased_signup() and sign_up_again(); values from a client are ignored.';

-- ── 3. Sign up again after a refund ──────────────────────────────────────────
-- Always for the caller (auth.uid()). True = signed up, false = the caller has no refunded sign-up for the date.
-- The row is deleted and inserted again as postgres, so that enforce_event_capacity() checks the date and the number of
-- places as for any other sign-up; if it refuses, the whole call is undone. RLS does not apply here, so the conditions of
-- the policy for free events are repeated.
CREATE OR REPLACE FUNCTION public.sign_up_again(p_event uuid, p_date date) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_user uuid := auth.uid();
  v_old  public.event_signups;
BEGIN
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;

  -- The event is locked first, as in enforce_event_capacity() and keep_purchased_item().
  PERFORM 1 FROM public.events e
    WHERE e.id = p_event AND e.is_published = true AND e.price_type IN ('free', 'donation')
    FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'The event is not open for free sign-up.' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_old FROM public.event_signups s
    WHERE s.event_id = p_event AND s.event_date = p_date AND s.user_id = v_user
    FOR UPDATE;
  IF v_old.id IS NULL OR v_old.payment_status <> 'refunded' THEN RETURN false; END IF;

  DELETE FROM public.event_signups WHERE id = v_old.id;
  INSERT INTO public.event_signups (id, event_id, event_date, user_id, payment_status, amount_paid_cents, earlier_purchases)
  VALUES (v_old.id, p_event, p_date, v_user, 'paid', 0,
    COALESCE(v_old.earlier_purchases, '[]'::jsonb) || jsonb_build_array(jsonb_build_object(
      'stripe_session_id', v_old.stripe_session_id, 'amount_paid_cents', v_old.amount_paid_cents,
      'withdrawal_consent_at', v_old.withdrawal_consent_at, 'withdrawal_consent_version', v_old.withdrawal_consent_version,
      'created_at', v_old.created_at)));
  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.sign_up_again(uuid, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sign_up_again(uuid, date) TO authenticated, service_role;

INSERT INTO public.admin_settings (key, value) VALUES ('schema_version', '20261229160000')
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
