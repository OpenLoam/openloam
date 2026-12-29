-- Cohort capacity in the database and the correct number of free seats (#203, follow-up to #191).
--
-- 1. RPC get_cohort_seats(p_course): seat counts per cohort. Counts free/paid (the same set as
--    ACTIVE_ENROLLMENT_STATUSES). Needed because RLS on enrollments only shows own rows, so
--    signed-out and other visitors got the wrong count when KursSida counted itself.
-- 2. Trigger enforce_cohort_capacity on enrollments: denies an enrollment that would become free/paid
--    in a full cohort (SQLSTATE P0001, hint 'cohort_full'), like enforce_event_capacity for events.
--
-- Decisions on payments and the webhook:
--   * The primary lock for paid enrollments is create-checkout-session (403 cohort_full before payment).
--   * The webhook must never lose a payment. When stripe-webhook (service_role) sets a row to
--     'paid' the trigger therefore lets it through, even if the cohort has become full (two buyers may have
--     paid at the same time), and logs a warning. Admin resolves the overbooking manually (refund
--     or raised cap). The exception applies ONLY to service_role + 'paid', not service_role + 'free':
--     free enrollments via an edge function (the campaign freebie) are denied when full.
--   * Self-enrollment via RLS (authenticated) and restore_enrollment are denied when full. restore_enrollment
--     then raises cohort_full so that admin/instructors see why; raise the cap first.
--   * Seat reservation for pending (the maintainer's decision 2026-12-02): create-checkout-session reserves a seat
--     via reserve_cohort_seat() BEFORE the Stripe session is created. A pending row with
--     seat_reserved_until > now() counts as a taken seat, so two buyers cannot pay for the same
--     last seat. The reservation expires by itself (no cleanup needed); the webhook exception
--     above still catches anyone who pays after the reservation expired. The count lives in ONE place,
--     _cohort_seats_taken(), used by the trigger, get_cohort_seats and reserve_cohort_seat.
--     A row that becomes paid takes its own seat and is counted once (the own row is excluded, and
--     seat_reserved_until is cleared by the trigger for everything except pending, also on INSERT by users).
--
--   * Foreign cohort: a row that becomes free/paid with a cohort_id belonging to another course is denied
--     (hint 'cohort_mismatch'). enrollments.cohort_id is NOT NULL, so a NULL cohort cannot occur.
--     The webhook exception (service_role + paid) deliberately also applies to mismatch: a completed payment
--     must never be lost, and reserve_cohort_seat validates that the cohort belongs to the course.
--   * get_cohort_seats only returns cohorts WITH a cap, so sales for unlimited cohorts
--     cannot be worked out by visitors.
--
-- Locking: the cohorts row is locked with FOR UPDATE so that two concurrent enrollments are serialised.

-- ── 0. Reservation column and shared count ─────────────────────────────────
-- Set only by reserve_cohort_seat (service_role). No column grant is needed for users: there is
-- no UPDATE policy for them, and the trigger clears the value for everything except pending.
ALTER TABLE public.enrollments ADD COLUMN IF NOT EXISTS seat_reserved_until timestamptz;

-- Taken seats in a cohort: active free/paid + pending with a live reservation. p_exclude = the row
-- that is itself getting a seat (not counted twice).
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
     AND (e.payment_status IN ('free', 'paid')
          OR (e.payment_status = 'pending' AND e.seat_reserved_until > now()));
$$;

REVOKE ALL ON FUNCTION public._cohort_seats_taken(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._cohort_seats_taken(uuid, uuid) TO service_role;

-- ── 1. Seat counts ──────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.get_cohort_seats(p_course uuid)
RETURNS TABLE (cohort_id uuid, max_participants integer, taken integer)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT ch.id,
         ch.max_participants,
         -- The caller's own pending row (live reservation after e.g. an aborted purchase) is not counted,
         -- so the buyer is not blocked by their own seat. Anon ⇒ no row ⇒ NULL.
         public._cohort_seats_taken(ch.id, (
           SELECT e.id FROM public.enrollments e
            WHERE e.user_id = (SELECT auth.uid()) AND e.course_id = p_course
              AND e.payment_status = 'pending'
            LIMIT 1))
  FROM public.cohorts ch
  JOIN public.courses c ON c.id = ch.course_id
  WHERE ch.course_id = p_course
    AND c.is_published = true
    AND ch.max_participants IS NOT NULL;
$$;

REVOKE ALL ON FUNCTION public.get_cohort_seats(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_cohort_seats(uuid) TO anon, authenticated, service_role;

-- ── 2. Capacity trigger ─────────────────────────────────────────────────────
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

  IF NEW.payment_status NOT IN ('free', 'paid') THEN
    RETURN NEW;
  END IF;

  -- A row that is already active in the same cohort takes no new seat
  IF TG_OP = 'UPDATE'
     AND OLD.cohort_id IS NOT DISTINCT FROM NEW.cohort_id
     AND OLD.payment_status IN ('free', 'paid') THEN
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

DROP TRIGGER IF EXISTS enforce_cohort_capacity ON public.enrollments;
CREATE TRIGGER enforce_cohort_capacity
  BEFORE INSERT OR UPDATE OF payment_status, cohort_id, seat_reserved_until ON public.enrollments
  FOR EACH ROW EXECUTE FUNCTION public.enforce_cohort_capacity();

-- ── 3. Reservation at checkout ──────────────────────────────────────────────
-- Called by create-checkout-session (service_role) before the Stripe session. Locks the cohort row, counts
-- taken seats (excluding the buyer's own row), denies with cohort_full if full and creates/updates
-- the buyer's pending row with a reservation valid until p_until (the same time as the Stripe session's expires_at; clamped to 1–120 min ahead, null ⇒ 35 min). Returns the enrollment id.
-- Permission: only service_role (REVOKE below); p_user comes from the edge function's verified
-- auth.getUser(), never from the client.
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
  -- Lock order: the enrollment row FIRST, then the cohort. The webhook's UPDATE (pending → paid) locks
  -- the enrollment row and the trigger then the cohort; if we take the locks in reverse order the two
  -- paths can deadlock. Both must therefore go enrollment → cohort.
  SELECT e.id, e.payment_status INTO v_existing, v_status
  FROM public.enrollments e WHERE e.user_id = p_user AND e.course_id = p_course
  FOR UPDATE;

  SELECT ch.max_participants, ch.course_id INTO v_max, v_course
  FROM public.cohorts ch WHERE ch.id = p_cohort
  FOR UPDATE;

  IF v_course IS DISTINCT FROM p_course THEN
    RAISE EXCEPTION 'Omgången hör inte till kursen.' USING ERRCODE = 'P0001', HINT = 'cohort_mismatch';
  END IF;

  IF v_status IN ('paid', 'removed') THEN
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

INSERT INTO public.admin_settings (key, value) VALUES ('schema_version', '20261201110000')
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
