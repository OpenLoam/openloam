-- the campaign's freebie course picks a cohort with seats left.
--
-- Previously claim-campaign-freebie picked the default cohort (otherwise the first open one) without looking at the cap.
-- If it was full the capacity trigger denied the enrollment and the error only showed in the log.
--
-- 1. campaign_leads.freebie_enrollment_status: the outcome of the course enrollment for the lead, so that admin sees
--    why no seat was given. NULL = no course freebie or a lead from before the migration.
-- 2. enroll_campaign_freebie(p_user, p_course): picks and enrolls in one and the same transaction.
--    Candidates in order: the default cohort, then open cohorts by start date (self-paced without
--    a date last). The first with seats left (the same count as get_cohort_seats and the trigger:
--    _cohort_seats_taken, i.e. free/paid/invoiced + live reservations; NULL cap = unlimited) gets
--    the enrollment. The cohort row is locked FOR UPDATE before the seat is counted, the same lock the trigger takes, so two
--    concurrent enrollments cannot both take the last seat. The trigger remains as the last lock.

-- ── 1. Outcome on the lead ───────────────────────────────────────────────────
ALTER TABLE public.campaign_leads
  ADD COLUMN IF NOT EXISTS freebie_enrollment_status text;

ALTER TABLE public.campaign_leads
  DROP CONSTRAINT IF EXISTS campaign_leads_freebie_enrollment_status_check;
ALTER TABLE public.campaign_leads
  ADD CONSTRAINT campaign_leads_freebie_enrollment_status_check
  CHECK (freebie_enrollment_status IS NULL OR freebie_enrollment_status IN (
    'enrolled',          -- new free enrollment made
    'already_enrolled',  -- the user already had an enrollment in the course (never touched)
    'no_account',        -- no account with the email address, no enrollment possible yet
    'cohort_full',       -- all possible cohorts are full
    'no_cohort',         -- the course has neither a default cohort nor an open cohort
    'failed'             -- other error (see the edge function log)
  ));

COMMENT ON COLUMN public.campaign_leads.freebie_enrollment_status IS
  'Utfall av freebie-kursens anmälan (#216). Sätts bara av claim-campaign-freebie (service_role).';

-- The table is read by admin (policy admin_read_campaign_leads) and only written by service_role.
-- No new policies or grants are needed for the column.

-- ── 2. Pick a cohort with seats and enroll ──────────────────────────────────
-- Permission: only service_role (REVOKE below). p_user comes from the edge function's lookup of
-- the profile via the email address; the function decides no permissions from it, it is only the target.
CREATE OR REPLACE FUNCTION public.enroll_campaign_freebie(p_user uuid, p_course uuid)
RETURNS TABLE (result text, enrolled_cohort_id uuid)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_candidate uuid;
  v_max integer;
  v_any boolean := false;
  v_inserted uuid;
BEGIN
  IF p_user IS NULL OR p_course IS NULL THEN
    RAISE EXCEPTION 'p_user och p_course krävs' USING ERRCODE = '22023';
  END IF;

  -- An existing enrollment (paid, invoiced, refunded, removed, another cohort) is never changed.
  IF EXISTS (SELECT 1 FROM public.enrollments e WHERE e.user_id = p_user AND e.course_id = p_course) THEN
    RETURN QUERY SELECT 'already_enrolled'::text, NULL::uuid;
    RETURN;
  END IF;

  FOR v_candidate IN
    SELECT ch.id
      FROM public.cohorts ch
     WHERE ch.course_id = p_course
       AND (ch.is_default OR ch.enrollment_open)
     ORDER BY ch.is_default DESC, ch.start_date ASC NULLS LAST, ch.created_at ASC, ch.id ASC
  LOOP
    v_any := true;

    SELECT ch.max_participants INTO v_max
      FROM public.cohorts ch WHERE ch.id = v_candidate
       FOR UPDATE;

    IF v_max IS NOT NULL AND public._cohort_seats_taken(v_candidate, NULL) >= v_max THEN
      CONTINUE;
    END IF;

    BEGIN
      INSERT INTO public.enrollments (user_id, course_id, cohort_id, payment_status)
      VALUES (p_user, p_course, v_candidate, 'free')
      ON CONFLICT (user_id, course_id) DO NOTHING
      RETURNING id INTO v_inserted;
    EXCEPTION WHEN SQLSTATE 'P0001' THEN
      -- The trigger (cohort_full/cohort_mismatch) should not be able to fire after the check above,
      -- but if it does the next cohort is tried instead of the whole call failing.
      RAISE WARNING 'Freebie-anmälan nekad i omgång %: %', v_candidate, SQLERRM;
      CONTINUE;
    END;

    IF v_inserted IS NULL THEN
      -- A concurrent enrollment got there first (unique user_id, course_id).
      RETURN QUERY SELECT 'already_enrolled'::text, NULL::uuid;
    ELSE
      RETURN QUERY SELECT 'enrolled'::text, v_candidate;
    END IF;
    RETURN;
  END LOOP;

  IF v_any THEN
    RETURN QUERY SELECT 'cohort_full'::text, NULL::uuid;
  ELSE
    RETURN QUERY SELECT 'no_cohort'::text, NULL::uuid;
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.enroll_campaign_freebie(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.enroll_campaign_freebie(uuid, uuid) TO service_role;

INSERT INTO public.admin_settings (key, value) VALUES ('schema_version', '20261211140000')
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
