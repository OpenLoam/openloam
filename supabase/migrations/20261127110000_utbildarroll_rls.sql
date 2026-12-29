-- Roles step 4: RLS and functions for instructors. Builds on the schema in
-- 20261127100000_utbildarroll_schema.sql (profiles.is_instructor, course_instructors,
-- is_instructor(), my_course_ids(), owns_course()). See docs/utredning-roller.md 5, 6, 7.3.
--
-- Principles:
--  * Existing admin policies are left untouched. Instructor policies are ADDED (policies are OR:ed).
--  * Everything TO authenticated, the (SELECT …) pattern, course_id = ANY ((SELECT my_course_ids())).
--  * my_course_ids() requires an active instructor role: a revoked instructor
--    (set_instructor(x, false), the links remain) gets an empty list and can
--    neither read nor write course content or personal data (the maintainer's decision 2026-11-27).
--    If the role is granted again, access comes back.
--  * WRITE and PERSONAL DATA (enrollments, progress, reflections, participant list) also
--    explicitly require is_instructor(), as an extra layer.
--  * Instructors get nothing on coupons, payments, refunds or course_instructors.

-- ── 1. courses.created_by: makes INSERT … RETURNING possible ────────────────
-- PostgREST/supabase-js `.insert().select()` requires the SELECT policy to let through
-- the new row. Postgres checks this BEFORE the row is written, i.e. before the AFTER
-- INSERT trigger (add_creator_as_instructor) has inserted the link into
-- course_instructors — and my_course_ids() is STABLE and does not see the row's own
-- statement anyway. Hence a separate path: the creator sees their new course as long as the row was created in the
-- current transaction (created_at = now()). After commit only the link applies,
-- so that admin can remove an instructor from a course without it "leaking back".
ALTER TABLE public.courses
  ADD COLUMN IF NOT EXISTS created_by uuid DEFAULT auth.uid()
  REFERENCES auth.users(id) ON DELETE SET NULL;

COMMENT ON COLUMN public.courses.created_by IS
  'Vem som skapade kursen (auth.uid() vid insert; NULL för service role/äldre rader). Används bara av RLS för INSERT … RETURNING.';

-- ── 2. courses ──────────────────────────────────────────────────────────────
DROP POLICY IF EXISTS "Utbildare skapar egna kurser" ON public.courses;
CREATE POLICY "Utbildare skapar egna kurser" ON public.courses
  FOR INSERT TO authenticated
  WITH CHECK (
    (SELECT public.is_instructor())
    AND created_by = (SELECT auth.uid())
    AND is_published = false               -- a new course starts as a draft; publishing happens via UPDATE
  );

DROP POLICY IF EXISTS "Utbildare läser egna kurser" ON public.courses;
CREATE POLICY "Utbildare läser egna kurser" ON public.courses
  FOR SELECT TO authenticated
  USING (
    id = ANY ((SELECT public.my_course_ids())::uuid[])          -- drafts too
    OR (
      created_by = (SELECT auth.uid())                  -- just created in this transaction
      AND created_at = now()
      AND (SELECT public.is_instructor())
    )
  );

DROP POLICY IF EXISTS "Utbildare ändrar egna kurser" ON public.courses;
CREATE POLICY "Utbildare ändrar egna kurser" ON public.courses
  FOR UPDATE TO authenticated
  USING ((SELECT public.is_instructor()) AND id = ANY ((SELECT public.my_course_ids())::uuid[]))
  WITH CHECK ((SELECT public.is_instructor()) AND id = ANY ((SELECT public.my_course_ids())::uuid[]));
-- Price, free flag and Discord are protected by the trigger courses_protect_commerce_columns.
-- No DELETE policy: instructors do not delete courses (admin does).

-- ── 3. modules, course_resources, cohorts (all have course_id) ──────────────
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['modules', 'course_resources', 'cohorts'] LOOP
    EXECUTE format('DROP POLICY IF EXISTS "Utbildare läser egna kursers innehåll" ON public.%I', t);
    EXECUTE format($f$CREATE POLICY "Utbildare läser egna kursers innehåll" ON public.%I
      FOR SELECT TO authenticated
      USING (course_id = ANY ((SELECT public.my_course_ids())::uuid[]))$f$, t);

    EXECUTE format('DROP POLICY IF EXISTS "Utbildare skapar i egna kurser" ON public.%I', t);
    EXECUTE format($f$CREATE POLICY "Utbildare skapar i egna kurser" ON public.%I
      FOR INSERT TO authenticated
      WITH CHECK ((SELECT public.is_instructor()) AND course_id = ANY ((SELECT public.my_course_ids())::uuid[]))$f$, t);

    EXECUTE format('DROP POLICY IF EXISTS "Utbildare ändrar i egna kurser" ON public.%I', t);
    EXECUTE format($f$CREATE POLICY "Utbildare ändrar i egna kurser" ON public.%I
      FOR UPDATE TO authenticated
      USING ((SELECT public.is_instructor()) AND course_id = ANY ((SELECT public.my_course_ids())::uuid[]))
      WITH CHECK ((SELECT public.is_instructor()) AND course_id = ANY ((SELECT public.my_course_ids())::uuid[]))$f$, t);

    EXECUTE format('DROP POLICY IF EXISTS "Utbildare raderar i egna kurser" ON public.%I', t);
    EXECUTE format($f$CREATE POLICY "Utbildare raderar i egna kurser" ON public.%I
      FOR DELETE TO authenticated
      USING ((SELECT public.is_instructor()) AND course_id = ANY ((SELECT public.my_course_ids())::uuid[]))$f$, t);
  END LOOP;
END $$;

-- ── 4. lessons (via a module in an own course) ──────────────────────────────
DROP POLICY IF EXISTS "Utbildare läser egna lektioner" ON public.lessons;
CREATE POLICY "Utbildare läser egna lektioner" ON public.lessons
  FOR SELECT TO authenticated
  USING (module_id IN (SELECT m.id FROM public.modules m WHERE m.course_id = ANY ((SELECT public.my_course_ids())::uuid[])));

DROP POLICY IF EXISTS "Utbildare skapar lektioner i egna kurser" ON public.lessons;
CREATE POLICY "Utbildare skapar lektioner i egna kurser" ON public.lessons
  FOR INSERT TO authenticated
  WITH CHECK (
    (SELECT public.is_instructor())
    AND module_id IN (SELECT m.id FROM public.modules m WHERE m.course_id = ANY ((SELECT public.my_course_ids())::uuid[]))
  );

DROP POLICY IF EXISTS "Utbildare ändrar lektioner i egna kurser" ON public.lessons;
CREATE POLICY "Utbildare ändrar lektioner i egna kurser" ON public.lessons
  FOR UPDATE TO authenticated
  USING (
    (SELECT public.is_instructor())
    AND module_id IN (SELECT m.id FROM public.modules m WHERE m.course_id = ANY ((SELECT public.my_course_ids())::uuid[]))
  )
  WITH CHECK (
    (SELECT public.is_instructor())
    AND module_id IN (SELECT m.id FROM public.modules m WHERE m.course_id = ANY ((SELECT public.my_course_ids())::uuid[]))
  );

DROP POLICY IF EXISTS "Utbildare raderar lektioner i egna kurser" ON public.lessons;
CREATE POLICY "Utbildare raderar lektioner i egna kurser" ON public.lessons
  FOR DELETE TO authenticated
  USING (
    (SELECT public.is_instructor())
    AND module_id IN (SELECT m.id FROM public.modules m WHERE m.course_id = ANY ((SELECT public.my_course_ids())::uuid[]))
  );

-- ── 5. Read access to own participants ──────────────────────────────────────
-- The enrollments row also has Stripe ids and amounts (the columns cannot be hidden
-- per policy); name and email go via get_my_participants() below, not via a policy on
-- profiles (recursion risk, see docs/utredning-roller.md 5.1).
DROP POLICY IF EXISTS "Utbildare läser egna anmälningar" ON public.enrollments;
CREATE POLICY "Utbildare läser egna anmälningar" ON public.enrollments
  FOR SELECT TO authenticated
  USING ((SELECT public.is_instructor()) AND course_id = ANY ((SELECT public.my_course_ids())::uuid[]));

-- lesson_progress has no course_id: lesson → module → course.
DROP POLICY IF EXISTS "Utbildare läser egna elevframsteg" ON public.lesson_progress;
CREATE POLICY "Utbildare läser egna elevframsteg" ON public.lesson_progress
  FOR SELECT TO authenticated
  USING (
    (SELECT public.is_instructor())
    AND lesson_id IN (
      SELECT l.id FROM public.lessons l
      JOIN public.modules m ON m.id = l.module_id
      WHERE m.course_id = ANY ((SELECT public.my_course_ids())::uuid[])
    )
  );

CREATE INDEX IF NOT EXISTS lesson_progress_lesson_id_idx ON public.lesson_progress (lesson_id);

-- Participant list for a course: name and email come from profiles without the instructor
-- getting read access to that table. Admin gets all courses; instructors only their own (and only
-- while the role is active).
CREATE OR REPLACE FUNCTION public.get_my_participants(p_course uuid)
RETURNS TABLE(user_id uuid, name text, email text, enrolled_at timestamptz, payment_status text, cohort_id uuid)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NULL
     OR NOT (public.is_admin() OR (public.is_instructor() AND public.owns_course(p_course))) THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
    SELECT e.user_id, p.name, p.email, e.enrolled_at, e.payment_status, e.cohort_id
    FROM public.enrollments e
    JOIN public.profiles p ON p.id = e.user_id
    WHERE e.course_id = p_course
    ORDER BY e.enrolled_at DESC;
END;
$$;

REVOKE ALL ON FUNCTION public.get_my_participants(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_my_participants(uuid) TO authenticated, service_role;

-- ── 6. Reflections ──────────────────────────────────────────────────────────
-- The visibility 'admin' means "participant + admin + the course's instructors". 'private' is
-- never visible to the instructor (not even masked). Reflections are read via the RPCs, not via
-- a policy on reflections (the visibility rules do not fit in a row policy).

-- Can the caller read/comment on the reflection as instructor? (Active role, own course,
-- visibility 'admin'.) SECURITY DEFINER because reflections is not readable for
-- the instructor — the policy on reflection_comments cannot look up the row itself.
CREATE OR REPLACE FUNCTION public.can_moderate_reflection(p_reflection uuid) RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT auth.uid() IS NOT NULL
    AND public.is_instructor()
    AND EXISTS (
      SELECT 1
      FROM public.reflections r
      JOIN public.lessons l ON l.id = r.lesson_id
      JOIN public.modules m ON m.id = l.module_id
      WHERE r.id = p_reflection
        AND r.visibility = 'admin'
        AND m.course_id = ANY (public.my_course_ids())
    );
$$;

REVOKE ALL ON FUNCTION public.can_moderate_reflection(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_moderate_reflection(uuid) TO authenticated, service_role;

DROP POLICY IF EXISTS "Kommentarer: utbildare läser" ON public.reflection_comments;
CREATE POLICY "Kommentarer: utbildare läser" ON public.reflection_comments
  FOR SELECT TO authenticated
  USING ((SELECT public.can_moderate_reflection(reflection_id)));

DROP POLICY IF EXISTS "Kommentarer: utbildare skriver" ON public.reflection_comments;
CREATE POLICY "Kommentarer: utbildare skriver" ON public.reflection_comments
  FOR INSERT TO authenticated
  WITH CHECK (
    user_id = (SELECT auth.uid())
    AND (SELECT public.can_moderate_reflection(reflection_id))
  );
-- Deleting own comments is covered by the existing policy "Användare kan radera egna kommentarer".

-- get_all_reflections_for_admin: admin as before; instructors get 'admin' reflections in
-- their own courses. The signature (with the ignored p_admin_id) is kept so that
-- existing calls and the baseline keep working; permission is decided by auth.uid().
CREATE OR REPLACE FUNCTION public.get_all_reflections_for_admin(p_admin_id uuid)
RETURNS TABLE(id uuid, lesson_id uuid, user_id uuid, created_at timestamp with time zone, visibility text, response_text text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  -- p_admin_id is ignored: permission is decided by the caller's session.
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;

  IF public.is_admin() THEN
    RETURN QUERY
      SELECT
        r.id,
        r.lesson_id,
        r.user_id,
        r.created_at,
        r.visibility,
        CASE WHEN r.visibility = 'private' THEN ''::text ELSE r.response_text END AS response_text
      FROM public.reflections r
      ORDER BY r.created_at DESC;
  ELSIF public.is_instructor() THEN
    RETURN QUERY
      SELECT r.id, r.lesson_id, r.user_id, r.created_at, r.visibility, r.response_text
      FROM public.reflections r
      JOIN public.lessons l ON l.id = r.lesson_id
      JOIN public.modules m ON m.id = l.module_id
      WHERE m.course_id = ANY (public.my_course_ids())
        AND r.visibility = 'admin'
      ORDER BY r.created_at DESC;
  ELSE
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.get_reflections_for_lesson(p_lesson_id uuid, p_user_id uuid)
RETURNS TABLE(id uuid, user_id uuid, created_at timestamp with time zone, visibility text, response_text text, masked boolean)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := (SELECT auth.uid());
BEGIN
  -- p_user_id is ignored: the caller is always the signed-in user.
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;

  IF public.is_admin() THEN
    -- Admin: admin+public in plain text, private masked
    RETURN QUERY
      SELECT r.id, r.user_id, r.created_at, r.visibility, r.response_text, false::boolean AS masked
      FROM public.reflections r
      WHERE r.lesson_id = p_lesson_id
        AND r.user_id != v_uid
        AND r.visibility IN ('admin', 'public')
      UNION ALL
      SELECT r.id, r.user_id, r.created_at, r.visibility, ''::text AS response_text, true::boolean AS masked
      FROM public.reflections r
      WHERE r.lesson_id = p_lesson_id
        AND r.user_id != v_uid
        AND r.visibility = 'private';
  ELSIF public.is_instructor() AND EXISTS (
    SELECT 1 FROM public.lessons l
    JOIN public.modules m ON m.id = l.module_id
    WHERE l.id = p_lesson_id AND m.course_id = ANY (public.my_course_ids())
  ) THEN
    -- Instructor on the lesson's course: admin+public in plain text, private not shown at all
    RETURN QUERY
      SELECT r.id, r.user_id, r.created_at, r.visibility, r.response_text, false::boolean AS masked
      FROM public.reflections r
      WHERE r.lesson_id = p_lesson_id
        AND r.user_id != v_uid
        AND r.visibility IN ('admin', 'public');
  ELSE
    -- Regular user (and instructors outside the course): only public
    RETURN QUERY
      SELECT r.id, r.user_id, r.created_at, r.visibility, r.response_text, false::boolean AS masked
      FROM public.reflections r
      WHERE r.lesson_id = p_lesson_id
        AND r.user_id != v_uid
        AND r.visibility = 'public';
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.get_all_reflections_for_admin(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_all_reflections_for_admin(uuid) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.get_reflections_for_lesson(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_reflections_for_lesson(uuid, uuid) TO authenticated, service_role;

-- ── 7. Storage: bucket media ────────────────────────────────────────────────
-- Instructors may upload the same file types the course import allows
-- (src/lib/courseExport/assets.ts: never svg/html/js). Two locks, both must hold:
--  * the file extension in the object's name, and
--  * the declared mimetype (metadata->>'mimetype', without parameters such as ;charset): Storage
--    serves the file with the Content-Type the client gave, so an "image.png" with text/html would otherwise be an
--    HTML page on the project's domain.
-- List kept in sync with ALLOWED_EXTENSIONS. DELETE only own objects. No SELECT policy:
-- listing (and thus other people's files) stays admin-only.
DROP POLICY IF EXISTS "Utbildare kan ladda upp" ON storage.objects;
CREATE POLICY "Utbildare kan ladda upp" ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'media'
    AND (SELECT public.is_instructor())
    AND lower(name) ~ '\.(jpe?g|png|gif|webp|avif|pdf|mp3|m4a|wav|ogg|txt|csv|docx?|xlsx?|pptx?|od[tsp])$'
    AND (
      lower(trim(split_part(metadata->>'mimetype', ';', 1))) IN (
        'image/jpeg', 'image/png', 'image/gif', 'image/webp', 'image/avif', 'application/pdf',
        'text/plain', 'text/csv',
        'application/msword',
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        'application/vnd.ms-excel',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'application/vnd.ms-powerpoint',
        'application/vnd.openxmlformats-officedocument.presentationml.presentation',
        'application/vnd.oasis.opendocument.text',
        'application/vnd.oasis.opendocument.spreadsheet',
        'application/vnd.oasis.opendocument.presentation'
      )
      -- audio: browsers give different variants (audio/x-m4a, audio/x-wav, audio/mp3 …);
      -- audio cannot carry scripts
      OR lower(trim(split_part(metadata->>'mimetype', ';', 1))) ~ '^audio/[a-z0-9.+-]+$'
    )
  );

DROP POLICY IF EXISTS "Utbildare kan radera egna filer" ON storage.objects;
CREATE POLICY "Utbildare kan radera egna filer" ON storage.objects
  FOR DELETE TO authenticated
  USING (
    bucket_id = 'media'
    AND (SELECT public.is_instructor())
    AND owner_id = (SELECT auth.uid())::text
  );

-- ── 8. Protected Discord columns on modules and lessons ─────────────────────
-- RLS is row based. Without this an instructor could set modules.discord_role_id to
-- the role id of a paid course and then let discord-assign-module-role (service role)
-- hand out the role. Same pattern as protect_course_commerce_columns:
--  * service role/SQL Editor (auth.uid() IS NULL) and admin are unaffected,
--  * INSERT by a non-admin ⇒ the columns are forced to their defaults (import and
--    duplication send Discord ids from the source),
--  * UPDATE by a non-admin that changes a protected column ⇒ 42501.
CREATE OR REPLACE FUNCTION public.protect_module_discord_columns() RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NULL OR public.is_admin() THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    NEW.discord_forum_channel_id := NULL;
    NEW.discord_role_id := NULL;
    NEW.discord_role_name := NULL;
    RETURN NEW;
  END IF;

  IF NEW.discord_forum_channel_id IS DISTINCT FROM OLD.discord_forum_channel_id
     OR NEW.discord_role_id IS DISTINCT FROM OLD.discord_role_id
     OR NEW.discord_role_name IS DISTINCT FROM OLD.discord_role_name THEN
    RAISE EXCEPTION 'Otillåtet: Discord-kopplingen på en modul kan bara ändras av admin.'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.protect_lesson_discord_columns() RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NULL OR public.is_admin() THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    NEW.discord_thread_id := NULL;
    NEW.discord_thread_enabled := false;
    RETURN NEW;
  END IF;

  IF NEW.discord_thread_id IS DISTINCT FROM OLD.discord_thread_id
     OR NEW.discord_thread_enabled IS DISTINCT FROM OLD.discord_thread_enabled THEN
    RAISE EXCEPTION 'Otillåtet: Discord-kopplingen på en lektion kan bara ändras av admin.'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.protect_module_discord_columns() FROM PUBLIC, anon, authenticated;
GRANT ALL ON FUNCTION public.protect_module_discord_columns() TO service_role;
REVOKE ALL ON FUNCTION public.protect_lesson_discord_columns() FROM PUBLIC, anon, authenticated;
GRANT ALL ON FUNCTION public.protect_lesson_discord_columns() TO service_role;

DROP TRIGGER IF EXISTS modules_protect_discord_columns ON public.modules;
CREATE TRIGGER modules_protect_discord_columns
  BEFORE INSERT OR UPDATE ON public.modules
  FOR EACH ROW EXECUTE FUNCTION public.protect_module_discord_columns();

DROP TRIGGER IF EXISTS lessons_protect_discord_columns ON public.lessons;
CREATE TRIGGER lessons_protect_discord_columns
  BEFORE INSERT OR UPDATE ON public.lessons
  FOR EACH ROW EXECUTE FUNCTION public.protect_lesson_discord_columns();

INSERT INTO public.admin_settings (key, value) VALUES ('schema_version', '20261127110000')
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
