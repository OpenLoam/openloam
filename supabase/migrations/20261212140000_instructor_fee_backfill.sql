-- #393 follow-up: fees for enrollments made before a billed instructor was chosen.
--
-- track_instructor_fee only creates a fee at the moment an enrollment becomes active. An admin who
-- picks the billed instructor afterwards (Admin → Kurser → utbildare, "debiteras") therefore got no
-- fees for participants who were already enrolled. This trigger fills that gap when
-- courses.billed_instructor_id is set or changed to an instructor:
--
-- * only while instructor billing is enabled and the instructor's fee is above 0 (same rules as
--   track_instructor_fee);
-- * only active enrollments (free/paid/invoiced) in that course that have no fee row yet, so a fee
--   that already exists (also one billed to another instructor or credited) is never touched;
-- * only enrollments made after the instructor was linked to the course
--   (course_instructors.created_at), so participants from before the instructor's time on the
--   course are never billed to them.
--
-- The fee is a snapshot of today's price and its credit period starts now (created_at = now()).
-- Errors only produce a WARNING, so saving the course never fails because of this.

CREATE OR REPLACE FUNCTION public.backfill_instructor_fees()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_cfg     record;
  v_fee     integer;
  v_linked  timestamptz;
BEGIN
  IF NEW.billed_instructor_id IS NULL
     OR NEW.billed_instructor_id IS NOT DISTINCT FROM OLD.billed_instructor_id THEN
    RETURN NULL;
  END IF;

  BEGIN
    SELECT * INTO v_cfg FROM public._instructor_billing();
    IF NOT v_cfg.enabled THEN RETURN NULL; END IF;

    SELECT COALESCE(p.instructor_fee_cents, v_cfg.fee_cents) INTO v_fee
      FROM public.profiles p WHERE p.id = NEW.billed_instructor_id;
    IF v_fee IS NULL OR v_fee <= 0 THEN RETURN NULL; END IF;

    SELECT ci.created_at INTO v_linked
      FROM public.course_instructors ci
     WHERE ci.course_id = NEW.id AND ci.user_id = NEW.billed_instructor_id;
    IF v_linked IS NULL THEN RETURN NULL; END IF;

    INSERT INTO public.instructor_fees (enrollment_id, instructor_id, course_id, user_id, amount_cents, currency)
    SELECT e.id, NEW.billed_instructor_id, NEW.id, e.user_id, v_fee, v_cfg.currency
      FROM public.enrollments e
     WHERE e.course_id = NEW.id
       AND e.payment_status IN ('free', 'paid', 'invoiced')
       AND e.enrolled_at >= v_linked
       AND NOT EXISTS (SELECT 1 FROM public.instructor_fees f WHERE f.enrollment_id = e.id)
    ON CONFLICT (enrollment_id) DO NOTHING;
  EXCEPTION WHEN others THEN
    RAISE WARNING 'backfill_instructor_fees (course %): % %', NEW.id, SQLSTATE, SQLERRM;
  END;
  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.backfill_instructor_fees() FROM PUBLIC, anon, authenticated;
GRANT ALL ON FUNCTION public.backfill_instructor_fees() TO service_role;

DROP TRIGGER IF EXISTS courses_backfill_instructor_fees ON public.courses;
CREATE TRIGGER courses_backfill_instructor_fees
  AFTER UPDATE OF billed_instructor_id ON public.courses
  FOR EACH ROW EXECUTE FUNCTION public.backfill_instructor_fees();

INSERT INTO public.admin_settings (key, value) VALUES ('schema_version', '20261212140000')
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
