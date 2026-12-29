-- the course titles in get_admin_users (Admin -> All users) only show
-- active enrollments (free/paid), like the other lists and counts.
-- Previously only 'removed' was excluded. The function is otherwise unchanged
-- (admin guard, SECURITY DEFINER, search_path, signature). CREATE OR REPLACE
-- keeps the owner and GRANT/REVOKE from the base schema (only authenticated and
-- service_role, not PUBLIC/anon); they are repeated anyway to be safe.

CREATE OR REPLACE FUNCTION "public"."get_admin_users"() RETURNS TABLE("id" "uuid", "email" "text", "name" "text", "is_admin" boolean, "created_at" timestamp with time zone, "last_sign_in_at" timestamp with time zone, "course_titles" "text"[], "service_titles" "text"[])
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
BEGIN
  IF auth.uid() IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.profiles AS _adm
    WHERE _adm.id = auth.uid() AND _adm.is_admin = true
  ) THEN
    RAISE EXCEPTION 'Atkomst nekad: admin-behorighet kravs';
  END IF;

  RETURN QUERY
  SELECT
    p.id,
    p.email,
    p.name,
    p.is_admin,
    p.created_at,
    au.last_sign_in_at,
    COALESCE(
      ARRAY_AGG(DISTINCT c.title ORDER BY c.title) FILTER (WHERE c.title IS NOT NULL),
      ARRAY[]::text[]
    ) AS course_titles,
    COALESCE(
      ARRAY_AGG(DISTINCT s.title ORDER BY s.title) FILTER (WHERE s.title IS NOT NULL AND sp.payment_status IN ('paid', 'free')),
      ARRAY[]::text[]
    ) AS service_titles
  FROM public.profiles p
  LEFT JOIN auth.users au ON au.id = p.id
  LEFT JOIN public.enrollments e ON e.user_id = p.id AND e.payment_status IN ('free', 'paid')
  LEFT JOIN public.courses c ON c.id = e.course_id
  LEFT JOIN public.service_purchases sp ON sp.user_id = p.id
  LEFT JOIN public.services s ON s.id = sp.service_id
  GROUP BY p.id, p.email, p.name, p.is_admin, p.created_at, au.last_sign_in_at;
END;
$$;

REVOKE ALL ON FUNCTION "public"."get_admin_users"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."get_admin_users"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."get_admin_users"() TO "service_role";

INSERT INTO public.admin_settings (key, value) VALUES ('schema_version', '20261201100000')
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
