-- #391 (participant admin stage 2): admin and the course's instructors add participants manually.
--
-- 1. enrollments.source + added_by: where the enrollment came from. Only 'manual' is set today (by the RPC
--    below); NULL = self-enrollment, purchase, invoice, freebie or an older row. Used by stage 4
--    (fee per participant) and as an audit trail. Ordinary users cannot set them
--    (trigger), so a self-enrollment can never pretend to be manual.
-- 2. enroll_participant(p_user, p_cohort, p_added_by): enrolls a user in a cohort.
--    SECURITY DEFINER, only service_role (the edge function enroll-participants has already checked
--    that the caller is admin or one of the course's instructors). Lock order as in reserve_cohort_seat:
--    the enrollment row first, then the cohort (the same as the webhook's UPDATE + the capacity trigger).
--    Outcomes:
--      enrolled          a new enrollment, or a failed/refunded/cancelled/expired row that
--                        is reactivated as 'free' in the cohort
--      already_enrolled  an active enrollment (free/paid/invoiced) already exists, not touched
--      removed           removed participant: restore instead (keeps progress and status)
--      checkout_pending  card purchase in progress with a live seat reservation, not touched
--      cohort_full       the cohort has no seat (the same count as get_cohort_seats)
--      no_cohort         the cohort does not exist
--    The cohort's enrollment_open is ignored: manual adding is meant precisely for closed cohorts.

-- ── 1. Columns ───────────────────────────────────────────────────────────────
ALTER TABLE public.enrollments
  ADD COLUMN IF NOT EXISTS source text,
  ADD COLUMN IF NOT EXISTS added_by uuid REFERENCES auth.users(id) ON DELETE SET NULL;

ALTER TABLE public.enrollments DROP CONSTRAINT IF EXISTS enrollments_source_check;
ALTER TABLE public.enrollments ADD CONSTRAINT enrollments_source_check
  CHECK (source IS NULL OR source IN ('self', 'checkout', 'invoice', 'freebie', 'manual'));

COMMENT ON COLUMN public.enrollments.source IS
  'Varifrån anmälan kom (#391). manual = tillagd av admin/utbildare; NULL = okänt/äldre.';
COMMENT ON COLUMN public.enrollments.added_by IS
  'Vem som lade till deltagaren manuellt (#391).';

CREATE INDEX IF NOT EXISTS enrollments_added_by_idx ON public.enrollments (added_by) WHERE added_by IS NOT NULL;

-- Signed-in users who are not admin may not set or change source/added_by.
CREATE OR REPLACE FUNCTION public.protect_enrollment_source()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF (SELECT auth.uid()) IS NULL OR public.is_admin() THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.source IS NOT NULL OR NEW.added_by IS NOT NULL THEN
      RAISE EXCEPTION 'Otillåtet: source och added_by sätts bara av servern.' USING ERRCODE = '42501';
    END IF;
  ELSIF NEW.source IS DISTINCT FROM OLD.source OR NEW.added_by IS DISTINCT FROM OLD.added_by THEN
    RAISE EXCEPTION 'Otillåtet: source och added_by sätts bara av servern.' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.protect_enrollment_source() FROM PUBLIC, anon, authenticated;
GRANT ALL ON FUNCTION public.protect_enrollment_source() TO service_role;

DROP TRIGGER IF EXISTS enrollments_protect_source ON public.enrollments;
CREATE TRIGGER enrollments_protect_source
  BEFORE INSERT OR UPDATE OF source, added_by ON public.enrollments
  FOR EACH ROW EXECUTE FUNCTION public.protect_enrollment_source();

-- ── 2. enroll_participant ────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.enroll_participant(p_user uuid, p_cohort uuid, p_added_by uuid)
RETURNS TABLE (result text, enrollment_id uuid)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_course uuid;
  v_max integer;
  v_existing public.enrollments%ROWTYPE;
  v_id uuid;
BEGIN
  IF p_user IS NULL OR p_cohort IS NULL THEN
    RAISE EXCEPTION 'p_user och p_cohort krävs' USING ERRCODE = '22023';
  END IF;

  -- The admin or instructor permission is checked in the edge function enroll-participants
  -- (requireCourseOwnerOrAdmin); the function can only be called as service_role.
  SELECT ch.course_id INTO v_course FROM public.cohorts ch WHERE ch.id = p_cohort;
  IF v_course IS NULL THEN
    RETURN QUERY SELECT 'no_cohort'::text, NULL::uuid;
    RETURN;
  END IF;

  -- Lock order: the enrollment row before the cohort (see the file header).
  SELECT * INTO v_existing FROM public.enrollments e
   WHERE e.user_id = p_user AND e.course_id = v_course
     FOR UPDATE;

  IF FOUND THEN
    IF v_existing.payment_status IN ('free', 'paid', 'invoiced') THEN
      RETURN QUERY SELECT 'already_enrolled'::text, v_existing.id;
      RETURN;
    ELSIF v_existing.payment_status = 'removed' THEN
      RETURN QUERY SELECT 'removed'::text, v_existing.id;
      RETURN;
    ELSIF v_existing.payment_status = 'pending'
          AND v_existing.seat_reserved_until IS NOT NULL
          AND v_existing.seat_reserved_until > now() THEN
      RETURN QUERY SELECT 'checkout_pending'::text, v_existing.id;
      RETURN;
    END IF;
    -- Remaining: failed, refunded, cancelled and pending without a live reservation ⇒ reactivated.
  END IF;

  SELECT ch.max_participants INTO v_max FROM public.cohorts ch WHERE ch.id = p_cohort FOR UPDATE;
  IF v_max IS NOT NULL AND public._cohort_seats_taken(p_cohort, v_existing.id) >= v_max THEN
    RETURN QUERY SELECT 'cohort_full'::text, NULL::uuid;
    RETURN;
  END IF;

  IF v_existing.id IS NOT NULL THEN
    UPDATE public.enrollments
       SET payment_status = 'free',
           cohort_id = p_cohort,
           seat_reserved_until = NULL,
           -- An old purchase does not belong to the new free enrollment (it remains in payments). The Stripe ids
           -- are cleared so that a late webhook for the old purchase cannot change the row.
           amount_paid_cents = 0,
           paid_at = NULL,
           purchase_type = 'course',
           stripe_session_id = NULL,
           stripe_payment_intent_id = NULL,
           source = 'manual',
           added_by = p_added_by,
           enrolled_at = now()
     WHERE id = v_existing.id
    RETURNING id INTO v_id;
  ELSE
    INSERT INTO public.enrollments (user_id, course_id, cohort_id, payment_status, source, added_by)
    VALUES (p_user, v_course, p_cohort, 'free', 'manual', p_added_by)
    ON CONFLICT (user_id, course_id) DO NOTHING
    RETURNING id INTO v_id;
    IF v_id IS NULL THEN
      -- A concurrent enrollment got there first (unique user_id, course_id).
      RETURN QUERY SELECT 'already_enrolled'::text, NULL::uuid;
      RETURN;
    END IF;
  END IF;

  RETURN QUERY SELECT 'enrolled'::text, v_id;
END;
$$;

REVOKE ALL ON FUNCTION public.enroll_participant(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.enroll_participant(uuid, uuid, uuid) TO service_role;

INSERT INTO public.admin_settings (key, value) VALUES ('schema_version', '20261212100000')
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
