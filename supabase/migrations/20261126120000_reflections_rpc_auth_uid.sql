-- The reflection functions decide permissions with auth.uid(), not with a parameter.
--
-- get_all_reflections_for_admin(p_admin_id) and get_reflections_for_lesson(…, p_user_id)
-- are SECURITY DEFINER and callable by all signed-in users. They looked up is_admin for the
-- uuid the caller passed in themselves. Now the caller's own identity is used, and
-- the parameters are ignored (the signatures are kept so existing calls keep working).

CREATE OR REPLACE FUNCTION public.get_all_reflections_for_admin(p_admin_id uuid)
RETURNS TABLE(id uuid, lesson_id uuid, user_id uuid, created_at timestamp with time zone, visibility text, response_text text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  -- p_admin_id is ignored: permission is decided by the caller's session.
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
    SELECT
      r.id,
      r.lesson_id,
      r.user_id,
      r.created_at,
      r.visibility,
      CASE WHEN r.visibility = 'private' THEN ''::text ELSE r.response_text END AS response_text
    FROM reflections r
    ORDER BY r.created_at DESC;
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
      FROM reflections r
      WHERE r.lesson_id = p_lesson_id
        AND r.user_id != v_uid
        AND r.visibility IN ('admin', 'public')
      UNION ALL
      SELECT r.id, r.user_id, r.created_at, r.visibility, ''::text AS response_text, true::boolean AS masked
      FROM reflections r
      WHERE r.lesson_id = p_lesson_id
        AND r.user_id != v_uid
        AND r.visibility = 'private';
  ELSE
    -- Regular user: only public
    RETURN QUERY
      SELECT r.id, r.user_id, r.created_at, r.visibility, r.response_text, false::boolean AS masked
      FROM reflections r
      WHERE r.lesson_id = p_lesson_id
        AND r.user_id != v_uid
        AND r.visibility = 'public';
  END IF;
END;
$$;

-- The privileges are unchanged compared with init (signed-in users + service_role), but
-- are spelled out so the migration is self-contained.
REVOKE ALL ON FUNCTION public.get_all_reflections_for_admin(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_all_reflections_for_admin(uuid) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.get_reflections_for_lesson(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_reflections_for_lesson(uuid, uuid) TO authenticated, service_role;

INSERT INTO public.admin_settings (key, value) VALUES ('schema_version', '20261126120000')
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
