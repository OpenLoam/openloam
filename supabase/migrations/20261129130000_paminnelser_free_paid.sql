-- Reminder emails only to enrollments with access: payment_status IN ('free','paid').
-- Previously only 'removed' was excluded, so pending/failed/refunded also got emails.
-- Copied from 20261128100000 with a changed condition; SECURITY DEFINER, search_path and
-- grants (only service_role, set in init and kept by CREATE OR REPLACE) are unchanged.
-- The functions have no auth.uid() guard and take no parameters (cron/service_role).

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
  JOIN enrollments e ON e.course_id = c.id AND e.payment_status IN ('free', 'paid')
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
    AND e.payment_status IN ('free', 'paid')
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
    WHERE e.payment_status IN ('free', 'paid')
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

-- Make sure the grants remain (idempotent).
REVOKE ALL ON FUNCTION public.get_drip_reminder_fixed(), public.get_drip_reminder_relative(), public.get_inactivity_reminders()
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_drip_reminder_fixed(), public.get_drip_reminder_relative(), public.get_inactivity_reminders()
  TO service_role;

INSERT INTO public.admin_settings (key, value) VALUES ('schema_version', '20261129130000')
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
