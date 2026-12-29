-- the visibility 'public' on reflections is removed entirely.
-- 'public' was removed from the app in 20260401100002 (save-reflection and AppLektion only take
-- private|admin), but the database still had a public read policy (even for anon), no CHECK and
-- RPCs that showed 'public' to other participants. A signed-in user could therefore write
-- visibility = 'public' directly via REST and make their reflection readable by everyone.

-- 1. Existing rows with another value become 'admin' (participant + admin + the course's instructors),
--    the same as the default. The count is printed as a NOTICE.
DO $$
DECLARE
  n integer;
BEGIN
  UPDATE public.reflections SET visibility = 'admin' WHERE visibility NOT IN ('private', 'admin');
  GET DIAGNOSTICS n = ROW_COUNT;
  RAISE NOTICE '#192: % reflektion(er) ändrades till admin', n;
END $$;

-- 2. Only private and admin may exist.
ALTER TABLE public.reflections DROP CONSTRAINT IF EXISTS reflections_visibility_check;
ALTER TABLE public.reflections
  ADD CONSTRAINT reflections_visibility_check CHECK (visibility IN ('private', 'admin'));

-- 3. The public read policy goes; admins' read policy without 'public'.
DROP POLICY IF EXISTS "Public reflections readable" ON public.reflections;
DROP POLICY IF EXISTS "Admin reads admin and public" ON public.reflections;
DROP POLICY IF EXISTS "Admin läser admin-reflektioner" ON public.reflections;
CREATE POLICY "Admin läser admin-reflektioner" ON public.reflections
  FOR SELECT TO authenticated
  USING (visibility = 'admin' AND (SELECT public.is_admin()));

-- 4. The RPCs without 'public'. Copied from 20261127110000 with the guard kept; only
--    the visibility conditions change. The signatures (with the ignored p_admin_id/p_user_id) are kept.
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
    -- Admin: admin in plain text, private masked
    RETURN QUERY
      SELECT r.id, r.user_id, r.created_at, r.visibility, r.response_text, false::boolean AS masked
      FROM public.reflections r
      WHERE r.lesson_id = p_lesson_id
        AND r.user_id != v_uid
        AND r.visibility = 'admin'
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
    -- Instructor on the lesson's course: admin in plain text, private not shown at all
    RETURN QUERY
      SELECT r.id, r.user_id, r.created_at, r.visibility, r.response_text, false::boolean AS masked
      FROM public.reflections r
      WHERE r.lesson_id = p_lesson_id
        AND r.user_id != v_uid
        AND r.visibility = 'admin';
  END IF;
  -- Others (ordinary participants, instructors outside the course): other people's reflections are not shown.
END;
$$;

REVOKE ALL ON FUNCTION public.get_all_reflections_for_admin(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_all_reflections_for_admin(uuid) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.get_reflections_for_lesson(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_reflections_for_lesson(uuid, uuid) TO authenticated, service_role;

INSERT INTO public.admin_settings (key, value) VALUES ('schema_version', '20261129150000')
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
