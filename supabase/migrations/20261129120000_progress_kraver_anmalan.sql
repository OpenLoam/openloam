-- lesson_progress and reflections require a valid enrollment.
-- Writing (INSERT/UPDATE) own rows requires the caller to have an enrollment with
-- payment_status IN ('free','paid') in the lesson's course (lessons → modules → courses),
-- or to be admin / an active instructor on the course (course staff can open lessons without enrolling).
-- SELECT and DELETE on own rows are unchanged: existing rows remain and a
-- restored participant gets their progress back. Preview (is_free_preview) saves
-- no progress in the frontend and is therefore not let through here.

-- Permission is decided by auth.uid(); the parameter is only the lesson the write concerns.
-- SECURITY DEFINER so that the check does not depend on the caller's read access to lessons/modules.
CREATE OR REPLACE FUNCTION public.can_write_lesson_data(p_lesson uuid) RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT auth.uid() IS NOT NULL AND EXISTS (
    SELECT 1
    FROM public.lessons l
    JOIN public.modules m ON m.id = l.module_id
    WHERE l.id = p_lesson
      AND (
        public.is_admin()
        OR m.course_id = ANY (public.my_course_ids())
        OR EXISTS (
          SELECT 1 FROM public.enrollments e
          WHERE e.user_id = auth.uid()
            AND e.course_id = m.course_id
            AND e.payment_status IN ('free', 'paid')
        )
      )
  );
$$;

REVOKE EXECUTE ON FUNCTION public.can_write_lesson_data(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_write_lesson_data(uuid) TO authenticated, service_role;

-- ── lesson_progress ─────────────────────────────────────────────────────────
-- The old policy was FOR ALL; split so that only writes require an enrollment.
DROP POLICY IF EXISTS "Användare hanterar sitt framsteg" ON public.lesson_progress;
DROP POLICY IF EXISTS "Användare läser sitt framsteg" ON public.lesson_progress;
DROP POLICY IF EXISTS "Användare skriver sitt framsteg" ON public.lesson_progress;
DROP POLICY IF EXISTS "Användare ändrar sitt framsteg" ON public.lesson_progress;
DROP POLICY IF EXISTS "Användare raderar sitt framsteg" ON public.lesson_progress;

CREATE POLICY "Användare läser sitt framsteg" ON public.lesson_progress
  FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()));

CREATE POLICY "Användare skriver sitt framsteg" ON public.lesson_progress
  FOR INSERT TO authenticated
  WITH CHECK (
    user_id = (SELECT auth.uid())
    AND (SELECT public.can_write_lesson_data(lesson_id))
  );

CREATE POLICY "Användare ändrar sitt framsteg" ON public.lesson_progress
  FOR UPDATE TO authenticated
  USING (user_id = (SELECT auth.uid()))
  WITH CHECK (
    user_id = (SELECT auth.uid())
    AND (SELECT public.can_write_lesson_data(lesson_id))
  );

CREATE POLICY "Användare raderar sitt framsteg" ON public.lesson_progress
  FOR DELETE TO authenticated
  USING (user_id = (SELECT auth.uid()));

-- ── reflections ─────────────────────────────────────────────────────────────
-- DELETE and all SELECT policies (including admins' and instructors') are left untouched.
DROP POLICY IF EXISTS "Own reflections writable" ON public.reflections;
DROP POLICY IF EXISTS "Own reflections updatable" ON public.reflections;

CREATE POLICY "Own reflections writable" ON public.reflections
  FOR INSERT TO authenticated
  WITH CHECK (
    user_id = (SELECT auth.uid())
    AND (SELECT public.can_write_lesson_data(lesson_id))
  );

CREATE POLICY "Own reflections updatable" ON public.reflections
  FOR UPDATE TO authenticated
  USING (user_id = (SELECT auth.uid()))
  WITH CHECK (
    user_id = (SELECT auth.uid())
    AND (SELECT public.can_write_lesson_data(lesson_id))
  );

INSERT INTO public.admin_settings (key, value) VALUES ('schema_version', '20261129120000')
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
