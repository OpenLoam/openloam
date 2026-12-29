-- Remove participants from a course (soft removal).
-- New status 'removed' on enrollments: access ends immediately (lesson RLS only lets
-- in 'free'/'paid'), but the row, the progress and the reflections remain so that the person
-- can be restored. The status is set ONLY via remove_enrollment/restore_enrollment below
-- (admin or the course's instructors). Users can neither set nor remove it themselves.

-- ── 1. Columns and status value ─────────────────────────────────────────────
ALTER TABLE public.enrollments
  ADD COLUMN IF NOT EXISTS removed_at timestamptz,
  ADD COLUMN IF NOT EXISTS removed_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS status_before_removal text;

COMMENT ON COLUMN public.enrollments.status_before_removal IS
  'Status (free|paid) före borttagning; återställs av restore_enrollment. NULL när raden inte är borttagen.';

ALTER TABLE public.enrollments DROP CONSTRAINT IF EXISTS enrollments_payment_status_check;
ALTER TABLE public.enrollments ADD CONSTRAINT enrollments_payment_status_check
  CHECK (payment_status = ANY (ARRAY['free', 'pending', 'paid', 'failed', 'refunded', 'removed']));

-- A removed row must be restorable correctly.
ALTER TABLE public.enrollments DROP CONSTRAINT IF EXISTS enrollments_removed_consistent;
ALTER TABLE public.enrollments ADD CONSTRAINT enrollments_removed_consistent
  CHECK (
    payment_status <> 'removed'
    OR (removed_at IS NOT NULL AND status_before_removal IN ('free', 'paid'))
  );

-- ── 2. Self-enrollment may never set the status ─────────────────────────────
-- Policies are OR:ed and there is no UPDATE/DELETE policy for users or
-- instructors on enrollments (instructors only have SELECT), so removal is only possible
-- via the RPCs. The INSERT policy is tightened so that a new row is always an ordinary free enrollment.
DROP POLICY IF EXISTS "Användare anmäler sig till gratiskurser" ON public.enrollments;
CREATE POLICY "Användare anmäler sig till gratiskurser" ON public.enrollments
  FOR INSERT TO authenticated
  WITH CHECK (
    (SELECT auth.uid()) = user_id
    AND payment_status = 'free'
    AND removed_at IS NULL
    AND removed_by IS NULL
    AND status_before_removal IS NULL
    AND EXISTS (
      SELECT 1 FROM public.courses c
      WHERE c.id = enrollments.course_id AND c.is_free = true AND c.is_published = true
    )
  );

-- ── 3. RPCs ─────────────────────────────────────────────────────────────────
-- Admin: all courses. Instructors: only their own courses (active role, owns_course).
-- Only 'free'/'paid' can be removed and only 'removed' can be restored, so that an instructor
-- can never lift a refunded/pending/failed row to paid.
CREATE OR REPLACE FUNCTION public.remove_enrollment(p_course uuid, p_user uuid) RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NULL
     OR NOT (public.is_admin() OR (public.is_instructor() AND public.owns_course(p_course))) THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;

  UPDATE public.enrollments
  SET status_before_removal = payment_status,
      payment_status = 'removed',
      removed_at = now(),
      removed_by = auth.uid()
  WHERE course_id = p_course
    AND user_id = p_user
    AND payment_status IN ('free', 'paid');

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Ingen aktiv anmälan att ta bort' USING ERRCODE = 'P0002';
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.restore_enrollment(p_course uuid, p_user uuid) RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NULL
     OR NOT (public.is_admin() OR (public.is_instructor() AND public.owns_course(p_course))) THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;

  UPDATE public.enrollments
  SET payment_status = status_before_removal,
      status_before_removal = NULL,
      removed_at = NULL,
      removed_by = NULL
  WHERE course_id = p_course
    AND user_id = p_user
    AND payment_status = 'removed'
    AND status_before_removal IN ('free', 'paid');

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Ingen borttagen anmälan att återställa' USING ERRCODE = 'P0002';
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.remove_enrollment(uuid, uuid), public.restore_enrollment(uuid, uuid)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.remove_enrollment(uuid, uuid), public.restore_enrollment(uuid, uuid)
  TO authenticated, service_role;

-- ── 4. Removed rows do not count as active ──────────────────────────────────
-- Copied from init.sql with an extra condition (CREATE OR REPLACE keeps grants and
-- owner). get_admin_users keeps its original admin guard.
CREATE OR REPLACE FUNCTION "public"."get_drip_reminder_fixed"() RETURNS TABLE("user_id" "uuid", "module_id" "uuid", "module_title" "text", "course_id" "uuid", "course_title" "text", "course_slug" "text", "course_language" "text", "email" "text", "unsubscribe_token" "text", "unlock_at" timestamp with time zone)
    LANGUAGE "sql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
  SELECT
    e.user_id,
    m.id      AS module_id,
    m.title   AS module_title,
    c.id      AS course_id,
    c.title   AS course_title,
    c.slug    AS course_slug,
    c.language AS course_language,
    p.email,
    p.unsubscribe_token,
    m.available_from AS unlock_at
  FROM modules  m
  JOIN courses  c ON c.id         = m.course_id
  JOIN enrollments e ON e.course_id = c.id AND e.payment_status <> 'removed'
  JOIN profiles p ON p.id         = e.user_id
  WHERE
    m.available_from IS NOT NULL
    AND m.send_reminder_email = true
    AND m.available_from
        BETWEEN NOW() + INTERVAL '23 hours' AND NOW() + INTERVAL '25 hours'
    AND NOT EXISTS (
      SELECT 1 FROM drip_reminder_sent s
      WHERE s.user_id = e.user_id AND s.module_id = m.id
    )
    AND p.email IS NOT NULL;
$$;

CREATE OR REPLACE FUNCTION "public"."get_drip_reminder_relative"() RETURNS TABLE("user_id" "uuid", "module_id" "uuid", "module_title" "text", "course_id" "uuid", "course_title" "text", "course_slug" "text", "course_language" "text", "email" "text", "unsubscribe_token" "text", "unlock_at" timestamp with time zone)
    LANGUAGE "sql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
  SELECT
    e.user_id,
    m.id                AS module_id,
    m.title             AS module_title,
    c.id                AS course_id,
    c.title             AS course_title,
    c.slug              AS course_slug,
    c.language          AS course_language,
    p.email,
    p.unsubscribe_token,
    CASE
      WHEN ch.drip_base = 'enrolled_at'
        THEN (e.enrolled_at + (m.available_after_days || ' days')::interval)
      ELSE
        (ch.start_date::timestamptz + (m.available_after_days || ' days')::interval)
    END AS unlock_at
  FROM enrollments e
  JOIN cohorts  ch ON ch.id        = e.cohort_id
  JOIN modules  m  ON m.course_id  = e.course_id
  JOIN courses  c  ON c.id         = m.course_id
  JOIN profiles p  ON p.id         = e.user_id
  WHERE
    m.available_after_days IS NOT NULL
    AND e.payment_status <> 'removed'
    AND m.send_reminder_email = true
    AND CASE
          WHEN ch.drip_base = 'enrolled_at'
            THEN (e.enrolled_at + (m.available_after_days || ' days')::interval)
          ELSE
            (ch.start_date::timestamptz + (m.available_after_days || ' days')::interval)
        END BETWEEN NOW() + INTERVAL '23 hours' AND NOW() + INTERVAL '25 hours'
    AND NOT EXISTS (
      SELECT 1 FROM drip_reminder_sent s
      WHERE s.user_id = e.user_id AND s.module_id = m.id
    )
    AND p.email IS NOT NULL;
$$;

CREATE OR REPLACE FUNCTION "public"."get_inactivity_reminders"() RETURNS TABLE("user_id" "uuid", "course_id" "uuid", "course_title" "text", "course_slug" "text", "email" "text", "unsubscribe_token" "uuid", "last_active" timestamp with time zone, "never_started" boolean)
    LANGUAGE "sql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
  WITH enrollment_stats AS (
    SELECT e.user_id, e.course_id, e.enrolled_at,
      COUNT(DISTINCT l.id)         AS total_lessons,
      COUNT(DISTINCT lp.lesson_id) AS completed_lessons,
      MAX(lp.completed_at)         AS last_lesson_at
    FROM enrollments e
    JOIN modules m ON m.course_id = e.course_id
    JOIN lessons l ON l.module_id = m.id
    LEFT JOIN lesson_progress lp ON lp.user_id = e.user_id AND lp.lesson_id = l.id
    WHERE e.payment_status <> 'removed'
    GROUP BY e.user_id, e.course_id, e.enrolled_at
  )
  SELECT es.user_id, es.course_id, c.title, c.slug, p.email, p.unsubscribe_token,
    COALESCE(es.last_lesson_at, es.enrolled_at) AS last_active,
    (es.last_lesson_at IS NULL) AS never_started
  FROM enrollment_stats es
  JOIN courses  c ON c.id = es.course_id
  JOIN profiles p ON p.id = es.user_id
  WHERE
    es.completed_lessons < es.total_lessons AND es.total_lessons > 0
    AND COALESCE(es.last_lesson_at, es.enrolled_at)
        BETWEEN NOW() - INTERVAL '8 days' AND NOW() - INTERVAL '6 days'
    AND NOT EXISTS (
      SELECT 1 FROM inactivity_reminder_sent irs
      WHERE irs.user_id = es.user_id AND irs.course_id = es.course_id
    )
    AND p.email IS NOT NULL;
$$;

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
  LEFT JOIN public.enrollments e ON e.user_id = p.id AND e.payment_status <> 'removed'
  LEFT JOIN public.courses c ON c.id = e.course_id
  LEFT JOIN public.service_purchases sp ON sp.user_id = p.id
  LEFT JOIN public.services s ON s.id = sp.service_id
  GROUP BY p.id, p.email, p.name, p.is_admin, p.created_at, au.last_sign_in_at;
END;
$$;

INSERT INTO public.admin_settings (key, value) VALUES ('schema_version', '20261128100000')
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
