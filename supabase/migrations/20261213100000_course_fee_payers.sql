-- #393 follow-up: several instructors can pay the per-enrolment fee for the same course.
--
-- Until now courses.billed_instructor_id named one paying instructor per course, and
-- instructor_fees had one row per enrolment. Decision (2026-12-13): every paying instructor
-- pays the full fee (their own price or the standard price) for every enrolment, and an
-- instructor's own copy of a course is paid for only by the instructor who made the copy.
--
-- 1. course_billed_instructors (course, instructor): who pays for a course. The composite foreign key
--    to course_instructors means a payer must be linked to the course, and unlinking removes the
--    payer (this replaces the triggers set_course_billed_instructor / clear_course_billed_instructor).
--    Only admins write (RLS); instructors read their own rows.
-- 2. Existing billed_instructor_id values are copied over, then the column and its triggers go.
-- 3. instructor_fees: one row per enrolment AND instructor (unique pair instead of unique enrolment).
-- 4. track_instructor_fee creates one fee per payer; reactivation within the credit period still
--    only reopens the credited rows.
-- 5. backfill_instructor_fees runs when a payer is added (was: when billed_instructor_id changed),
--    per instructor: an enrolment that already has a fee for another payer still gets one.
-- 6. A non-admin instructor who copies a course they pay for becomes the payer of the copy.
--
-- contract: courses.billed_instructor_id (20261212120000) has never been in a release (0.1.0 is not
-- out yet); the previous frontend only reads it when the column exists ('billed_instructor_id' in course).

-- ── 1. Payers per course ──────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.course_billed_instructors (
  course_id  uuid NOT NULL,
  user_id    uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (course_id, user_id),
  CONSTRAINT course_billed_instructors_linked
    FOREIGN KEY (course_id, user_id) REFERENCES public.course_instructors (course_id, user_id) ON DELETE CASCADE
);

COMMENT ON TABLE public.course_billed_instructors IS
  'Instructors who pay the per-enrolment fee for a course (#393). Each pays the full fee. Must be linked to the course.';

CREATE INDEX IF NOT EXISTS course_billed_instructors_user_idx ON public.course_billed_instructors (user_id);

ALTER TABLE public.course_billed_instructors ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.course_billed_instructors FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, DELETE ON TABLE public.course_billed_instructors TO authenticated;
GRANT ALL ON TABLE public.course_billed_instructors TO service_role;

DROP POLICY IF EXISTS "Admin and own instructor read payers" ON public.course_billed_instructors;
CREATE POLICY "Admin and own instructor read payers" ON public.course_billed_instructors
  FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()) OR (SELECT public.is_admin()));

DROP POLICY IF EXISTS "Admin adds payers" ON public.course_billed_instructors;
CREATE POLICY "Admin adds payers" ON public.course_billed_instructors
  FOR INSERT TO authenticated
  WITH CHECK ((SELECT public.is_admin()));

DROP POLICY IF EXISTS "Admin removes payers" ON public.course_billed_instructors;
CREATE POLICY "Admin removes payers" ON public.course_billed_instructors
  FOR DELETE TO authenticated
  USING ((SELECT public.is_admin()));

-- ── 2. Move the existing values, drop the old column ─────────────────────────
-- Copied before the backfill trigger below exists: these payers' fees were already handled.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns
              WHERE table_schema = 'public' AND table_name = 'courses' AND column_name = 'billed_instructor_id') THEN
    INSERT INTO public.course_billed_instructors (course_id, user_id)
    SELECT c.id, c.billed_instructor_id
      FROM public.courses c
      JOIN public.course_instructors ci ON ci.course_id = c.id AND ci.user_id = c.billed_instructor_id
    ON CONFLICT DO NOTHING;
  END IF;
END $$;

DROP TRIGGER IF EXISTS courses_set_billed_instructor ON public.courses;
DROP TRIGGER IF EXISTS courses_backfill_instructor_fees ON public.courses;
DROP TRIGGER IF EXISTS course_instructors_clear_billed ON public.course_instructors;
DROP FUNCTION IF EXISTS public.set_course_billed_instructor();
DROP FUNCTION IF EXISTS public.clear_course_billed_instructor();
ALTER TABLE public.courses DROP COLUMN IF EXISTS billed_instructor_id;

-- ── 3. One fee per enrolment and instructor ──────────────────────────────────
ALTER TABLE public.instructor_fees DROP CONSTRAINT IF EXISTS instructor_fees_enrollment_id_key;
ALTER TABLE public.instructor_fees DROP CONSTRAINT IF EXISTS instructor_fees_enrollment_instructor_key;
ALTER TABLE public.instructor_fees
  ADD CONSTRAINT instructor_fees_enrollment_instructor_key UNIQUE (enrollment_id, instructor_id);

COMMENT ON TABLE public.instructor_fees IS
  'Fee per enrolment and paying instructor (#393). Created by triggers on enrollments and course_billed_instructors.';

-- ── 4. Fee when an enrolment becomes active, credit when it stops being active ─
-- Errors here must never stop an enrolment (stripe-webhook, invoice, manual add): caught and logged.
CREATE OR REPLACE FUNCTION public.track_instructor_fee()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_active  text[] := ARRAY['free', 'paid', 'invoiced'];
  v_now     boolean := NEW.payment_status = ANY (v_active);
  v_before  boolean := TG_OP = 'UPDATE' AND OLD.payment_status = ANY (v_active);
  v_cfg     record;
BEGIN
  IF v_now = v_before THEN
    RETURN NULL;
  END IF;

  BEGIN
    SELECT * INTO v_cfg FROM public._instructor_billing();

    IF v_now THEN
      -- Active again after a credit: the same rows become pending again (no new fees).
      UPDATE public.instructor_fees
         SET status = 'pending', credited_at = NULL
       WHERE enrollment_id = NEW.id AND status = 'credited';
      IF FOUND THEN RETURN NULL; END IF;

      IF NOT v_cfg.enabled THEN RETURN NULL; END IF;

      INSERT INTO public.instructor_fees (enrollment_id, instructor_id, course_id, user_id, amount_cents, currency)
      SELECT NEW.id, b.user_id, NEW.course_id, NEW.user_id,
             COALESCE(p.instructor_fee_cents, v_cfg.fee_cents), v_cfg.currency
        FROM public.course_billed_instructors b
        JOIN public.profiles p ON p.id = b.user_id
       WHERE b.course_id = NEW.course_id
         AND COALESCE(p.instructor_fee_cents, v_cfg.fee_cents) > 0
      ON CONFLICT (enrollment_id, instructor_id) DO NOTHING;
    ELSE
      UPDATE public.instructor_fees
         SET status = 'credited', credited_at = now()
       WHERE enrollment_id = NEW.id
         AND status = 'pending'
         AND created_at > now() - make_interval(days => v_cfg.credit_days);
    END IF;
  EXCEPTION WHEN others THEN
    RAISE WARNING 'track_instructor_fee (enrolment %): % %', NEW.id, SQLSTATE, SQLERRM;
  END;
  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.track_instructor_fee() FROM PUBLIC, anon, authenticated;
GRANT ALL ON FUNCTION public.track_instructor_fee() TO service_role;

-- ── 5. Fees afterwards when a payer is added ─────────────────────────────────
-- Same rules as 20261212140000, now per instructor: only while billing is on and the price > 0,
-- only active enrolments made after the instructor was linked to the course, and only those without
-- a fee row for this instructor. The credit period starts now. Errors only give a WARNING.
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
  BEGIN
    SELECT * INTO v_cfg FROM public._instructor_billing();
    IF NOT v_cfg.enabled THEN RETURN NULL; END IF;

    SELECT COALESCE(p.instructor_fee_cents, v_cfg.fee_cents) INTO v_fee
      FROM public.profiles p WHERE p.id = NEW.user_id;
    IF v_fee IS NULL OR v_fee <= 0 THEN RETURN NULL; END IF;

    SELECT ci.created_at INTO v_linked
      FROM public.course_instructors ci
     WHERE ci.course_id = NEW.course_id AND ci.user_id = NEW.user_id;
    IF v_linked IS NULL THEN RETURN NULL; END IF;

    INSERT INTO public.instructor_fees (enrollment_id, instructor_id, course_id, user_id, amount_cents, currency)
    SELECT e.id, NEW.user_id, NEW.course_id, e.user_id, v_fee, v_cfg.currency
      FROM public.enrollments e
     WHERE e.course_id = NEW.course_id
       AND e.payment_status IN ('free', 'paid', 'invoiced')
       AND e.enrolled_at >= v_linked
       AND NOT EXISTS (SELECT 1 FROM public.instructor_fees f
                        WHERE f.enrollment_id = e.id AND f.instructor_id = NEW.user_id)
    ON CONFLICT (enrollment_id, instructor_id) DO NOTHING;
  EXCEPTION WHEN others THEN
    RAISE WARNING 'backfill_instructor_fees (course %, instructor %): % %', NEW.course_id, NEW.user_id, SQLSTATE, SQLERRM;
  END;
  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.backfill_instructor_fees() FROM PUBLIC, anon, authenticated;
GRANT ALL ON FUNCTION public.backfill_instructor_fees() TO service_role;

DROP TRIGGER IF EXISTS course_billed_instructors_backfill ON public.course_billed_instructors;
CREATE TRIGGER course_billed_instructors_backfill
  AFTER INSERT ON public.course_billed_instructors
  FOR EACH ROW EXECUTE FUNCTION public.backfill_instructor_fees();

-- ── 6. An instructor's own copy is paid for by that instructor ───────────────
-- AFTER INSERT triggers on courses fire in name order: courses_add_creator_as_instructor has already
-- linked the instructor (the foreign key needs that row). Admins choose payers themselves ("Copy to
-- instructor" adds the chosen instructor); service role is left alone.
CREATE OR REPLACE FUNCTION public.copy_course_fee_payer()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := (SELECT auth.uid());
BEGIN
  IF v_uid IS NULL OR NEW.source_course_id IS NULL OR public.is_admin() THEN
    RETURN NULL;
  END IF;
  IF EXISTS (SELECT 1 FROM public.course_billed_instructors b
              WHERE b.course_id = NEW.source_course_id AND b.user_id = v_uid)
     AND EXISTS (SELECT 1 FROM public.course_instructors ci
                  WHERE ci.course_id = NEW.id AND ci.user_id = v_uid) THEN
    INSERT INTO public.course_billed_instructors (course_id, user_id)
    VALUES (NEW.id, v_uid)
    ON CONFLICT DO NOTHING;
  END IF;
  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.copy_course_fee_payer() FROM PUBLIC, anon, authenticated;
GRANT ALL ON FUNCTION public.copy_course_fee_payer() TO service_role;

DROP TRIGGER IF EXISTS courses_copy_fee_payer ON public.courses;
CREATE TRIGGER courses_copy_fee_payer
  AFTER INSERT ON public.courses
  FOR EACH ROW EXECUTE FUNCTION public.copy_course_fee_payer();

INSERT INTO public.admin_settings (key, value) VALUES ('schema_version', '20261213100000')
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
