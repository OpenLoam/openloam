-- Bulk actions in the participant list (plan docs/plan-participant-admin.md, stage 3).
--
-- 1. remove_enrollments / restore_enrollments: the same rules and guard as the single
--    remove_enrollment/restore_enrollment, but for several participants in a course, with an outcome
--    per participant instead of an error. An enrollment is unique per (course, user), so the list is
--    user ids in a course.
-- 2. sent_emails.sent_by: who sent a mailing. Needed for the daily limit for instructors in
--    the edge function send-participant-email (counts recipients over the last day). NULL = older row
--    or a mailing not made by a signed-in person.

-- ── 1. Remove / restore several ──────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.remove_enrollments(p_course uuid, p_users uuid[])
RETURNS TABLE(user_id uuid, result text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user uuid;
BEGIN
  IF auth.uid() IS NULL
     OR NOT (public.is_admin() OR (public.is_instructor() AND public.owns_course(p_course))) THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;
  IF p_users IS NULL OR cardinality(p_users) = 0 THEN
    RETURN;
  END IF;
  IF cardinality(p_users) > 500 THEN
    RAISE EXCEPTION 'För många deltagare i ett anrop (högst 500)' USING ERRCODE = '22023';
  END IF;

  FOREACH v_user IN ARRAY (SELECT array_agg(DISTINCT u) FROM unnest(p_users) AS u) LOOP
    UPDATE public.enrollments e
    SET status_before_removal = e.payment_status,
        payment_status = 'removed',
        removed_at = now(),
        removed_by = auth.uid()
    WHERE e.course_id = p_course
      AND e.user_id = v_user
      AND e.payment_status IN ('free', 'paid', 'invoiced');

    user_id := v_user;
    result := CASE WHEN FOUND THEN 'removed' ELSE 'not_active' END;
    RETURN NEXT;
  END LOOP;
END;
$$;

CREATE OR REPLACE FUNCTION public.restore_enrollments(p_course uuid, p_users uuid[])
RETURNS TABLE(user_id uuid, result text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user uuid;
  v_hint text;
BEGIN
  IF auth.uid() IS NULL
     OR NOT (public.is_admin() OR (public.is_instructor() AND public.owns_course(p_course))) THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;
  IF p_users IS NULL OR cardinality(p_users) = 0 THEN
    RETURN;
  END IF;
  IF cardinality(p_users) > 500 THEN
    RAISE EXCEPTION 'För många deltagare i ett anrop (högst 500)' USING ERRCODE = '22023';
  END IF;

  FOREACH v_user IN ARRAY (SELECT array_agg(DISTINCT u) FROM unnest(p_users) AS u) LOOP
    user_id := v_user;
    BEGIN
      -- The capacity trigger (enforce_cohort_capacity) can deny with hint 'cohort_full'; then
      -- only this participant's change is rolled back and the row stays 'removed'.
      UPDATE public.enrollments e
      SET payment_status = e.status_before_removal,
          status_before_removal = NULL,
          removed_at = NULL,
          removed_by = NULL
      WHERE e.course_id = p_course
        AND e.user_id = v_user
        AND e.payment_status = 'removed'
        AND e.status_before_removal IN ('free', 'paid', 'invoiced');
      result := CASE WHEN FOUND THEN 'restored' ELSE 'not_removed' END;
    EXCEPTION WHEN SQLSTATE 'P0001' THEN
      GET STACKED DIAGNOSTICS v_hint = PG_EXCEPTION_HINT;
      IF v_hint IS DISTINCT FROM 'cohort_full' THEN
        RAISE;
      END IF;
      result := 'cohort_full';
    END;
    RETURN NEXT;
  END LOOP;
END;
$$;

REVOKE ALL ON FUNCTION public.remove_enrollments(uuid, uuid[]), public.restore_enrollments(uuid, uuid[])
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.remove_enrollments(uuid, uuid[]), public.restore_enrollments(uuid, uuid[])
  TO authenticated, service_role;

-- ── 2. Who sent a mailing ────────────────────────────────────────────────────
ALTER TABLE public.sent_emails
  ADD COLUMN IF NOT EXISTS sent_by uuid REFERENCES auth.users(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS sent_emails_sent_by_idx ON public.sent_emails (sent_by, sent_at)
  WHERE sent_by IS NOT NULL;

INSERT INTO public.admin_settings (key, value) VALUES ('schema_version', '20261212110000')
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
