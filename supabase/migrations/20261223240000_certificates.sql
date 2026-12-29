-- Course certificates. Decisions by the maintainer 2026-12-23 in the issue:
--   * Per course: off (default), 'lessons' (all lessons done) or 'manual' (marked by an admin or the course's instructor).
--   * For free, paid and invoiced. Stays valid after 'removed', revoked when the purchase is undone.
--   * A public check by unguessable id shows only name, course and date.
-- Certificates are written only by the functions below, never by a participant or directly by an admin.

ALTER TABLE public.courses ADD COLUMN IF NOT EXISTS certificate_mode text NOT NULL DEFAULT 'off'
  CHECK (certificate_mode IN ('off', 'lessons', 'manual'));

CREATE TABLE IF NOT EXISTS public.certificates (
  -- Also the address of the public check: random (122 bits), never listed for others.
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- CASCADE: when the account is deleted, the name and the public check disappear with it.
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  course_id uuid REFERENCES public.courses(id) ON DELETE SET NULL,
  -- As they were when the certificate was issued.
  participant_name text NOT NULL CHECK (btrim(participant_name) <> ''),
  course_title text NOT NULL,
  language text NOT NULL,
  issued_on date NOT NULL DEFAULT (now() AT TIME ZONE 'Europe/Stockholm')::date,
  -- NULL = issued automatically.
  issued_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  revoked_at timestamptz,
  revoked_reason text CHECK (revoked_reason IN ('refunded', 'manual')),
  CHECK ((revoked_at IS NULL) = (revoked_reason IS NULL)),
  UNIQUE (user_id, course_id)
);
CREATE INDEX IF NOT EXISTS certificates_course ON public.certificates (course_id);
CREATE INDEX IF NOT EXISTS certificates_issued_by ON public.certificates (issued_by);

ALTER TABLE public.certificates ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Participants read their own certificates" ON public.certificates;
DROP POLICY IF EXISTS "Admin reads certificates" ON public.certificates;
DROP POLICY IF EXISTS "Instructors read certificates in their courses" ON public.certificates;
CREATE POLICY "Participants read their own certificates" ON public.certificates
  FOR SELECT TO authenticated USING (user_id = (SELECT auth.uid()));
CREATE POLICY "Admin reads certificates" ON public.certificates
  FOR SELECT TO authenticated USING ((SELECT public.is_admin()));
CREATE POLICY "Instructors read certificates in their courses" ON public.certificates
  FOR SELECT TO authenticated
  USING ((SELECT public.is_instructor()) AND course_id = ANY ((SELECT public.my_course_ids())::uuid[]));
GRANT SELECT ON public.certificates TO authenticated;
GRANT ALL ON public.certificates TO service_role;

-- ── Issuing ─────────────────────────────────────────────────────────────────────
-- All lessons done, for an enrolment that gives access. Coaching lessons count only for those who bought
-- coaching: others never see them (same rule as AppCourse.tsx).
CREATE OR REPLACE FUNCTION public._course_completed(p_user uuid, p_course uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1
      FROM enrollments e
      JOIN modules m ON m.course_id = e.course_id
      JOIN lessons l ON l.module_id = m.id
           AND (l.content_type IS DISTINCT FROM 'coaching' OR e.purchase_type = 'bundle')
      LEFT JOIN lesson_progress lp ON lp.lesson_id = l.id AND lp.user_id = e.user_id
     WHERE e.user_id = p_user AND e.course_id = p_course AND e.payment_status IN ('free', 'paid', 'invoiced')
     GROUP BY e.id
    HAVING count(DISTINCT l.id) = count(DISTINCT lp.lesson_id));
$$;

-- Issues if the course's rule is met. A certificate revoked by hand is never issued again automatically;
-- one revoked by a refund is, once the course has been bought again.
-- Returns 'ok' or why not: off, not_active, not_completed, not_marked, name_missing, revoked.
CREATE OR REPLACE FUNCTION public._issue_certificate(p_user uuid, p_course uuid, p_by uuid) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_course courses%ROWTYPE;
  v_old certificates%ROWTYPE;
  v_name text;
BEGIN
  SELECT * INTO v_old FROM certificates WHERE user_id = p_user AND course_id = p_course FOR UPDATE;
  IF v_old.id IS NOT NULL AND v_old.revoked_at IS NULL THEN RETURN 'ok'; END IF;

  SELECT * INTO v_course FROM courses WHERE id = p_course;
  IF v_course.id IS NULL OR v_course.certificate_mode = 'off' THEN RETURN 'off'; END IF;
  IF NOT EXISTS (SELECT 1 FROM enrollments WHERE user_id = p_user AND course_id = p_course
                  AND payment_status IN ('free', 'paid', 'invoiced')) THEN RETURN 'not_active'; END IF;
  IF p_by IS NULL AND v_course.certificate_mode = 'manual' THEN RETURN 'not_marked'; END IF;
  IF p_by IS NULL AND v_old.revoked_reason = 'manual' THEN RETURN 'revoked'; END IF;
  IF v_course.certificate_mode = 'lessons' AND NOT _course_completed(p_user, p_course) THEN RETURN 'not_completed'; END IF;
  SELECT btrim(name) INTO v_name FROM profiles WHERE id = p_user;
  IF COALESCE(v_name, '') = '' THEN RETURN 'name_missing'; END IF;

  INSERT INTO certificates (user_id, course_id, participant_name, course_title, language, issued_by)
  VALUES (p_user, p_course, v_name, v_course.title, v_course.language, p_by)
  ON CONFLICT (user_id, course_id) DO UPDATE SET
    participant_name = EXCLUDED.participant_name,
    course_title = EXCLUDED.course_title,
    language = EXCLUDED.language,
    issued_by = EXCLUDED.issued_by,
    -- Revoked by hand and issued again (a misspelled name): the date the course was completed stays.
    issued_on = CASE WHEN certificates.revoked_reason = 'manual' THEN certificates.issued_on ELSE EXCLUDED.issued_on END,
    revoked_at = NULL, revoked_reason = NULL
  WHERE certificates.revoked_at IS NOT NULL;
  RETURN 'ok';
END;
$$;

-- A certificate must never stop a lesson from being marked as done, nor a refund from being registered.
CREATE OR REPLACE FUNCTION public.certificate_on_progress() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM _issue_certificate(NEW.user_id, m.course_id, NULL)
     FROM lessons l JOIN modules m ON m.id = l.module_id JOIN courses c ON c.id = m.course_id
    WHERE l.id = NEW.lesson_id AND c.certificate_mode = 'lessons';
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'certificate_on_progress: %', SQLERRM;
  RETURN NULL;
END;
$$;
DROP TRIGGER IF EXISTS lesson_progress_certificate ON public.lesson_progress;
CREATE TRIGGER lesson_progress_certificate AFTER INSERT ON public.lesson_progress
  FOR EACH ROW EXECUTE FUNCTION public.certificate_on_progress();

-- The purchase is undone: refunded, or the invoice was cancelled. 'removed' keeps the certificate.
CREATE OR REPLACE FUNCTION public.certificate_on_refund() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  UPDATE certificates SET revoked_at = now(), revoked_reason = 'refunded'
   WHERE user_id = NEW.user_id AND course_id = NEW.course_id AND revoked_at IS NULL;
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'certificate_on_refund: %', SQLERRM;
  RETURN NULL;
END;
$$;
DROP TRIGGER IF EXISTS enrollments_certificate_refund ON public.enrollments;
CREATE TRIGGER enrollments_certificate_refund AFTER UPDATE OF payment_status ON public.enrollments
  FOR EACH ROW WHEN (NEW.payment_status IN ('refunded', 'cancelled') AND OLD.payment_status IS DISTINCT FROM NEW.payment_status)
  EXECUTE FUNCTION public.certificate_on_refund();

-- ── Called from the site ────────────────────────────────────────────────────────
-- The participant's course page. Also issues what the trigger could not: the course was completed before
-- certificates were switched on, or the name was missing then.
CREATE OR REPLACE FUNCTION public.claim_my_certificate(p_course uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_status text; v_id uuid;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501'; END IF;
  v_status := _issue_certificate(auth.uid(), p_course, NULL);
  SELECT id INTO v_id FROM certificates WHERE user_id = auth.uid() AND course_id = p_course AND revoked_at IS NULL;
  RETURN jsonb_build_object('status', v_status, 'id', v_id);
END;
$$;

-- Admin or the course's instructor: true = completed (issue, or issue again after revoking), false = revoke.
CREATE OR REPLACE FUNCTION public.set_certificate(p_course uuid, p_user uuid, p_issued boolean) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT (is_admin() OR (is_instructor() AND owns_course(p_course))) THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;
  IF p_issued THEN RETURN _issue_certificate(p_user, p_course, auth.uid()); END IF;
  UPDATE certificates SET revoked_at = now(), revoked_reason = 'manual'
   WHERE user_id = p_user AND course_id = p_course AND revoked_at IS NULL;
  RETURN 'ok';
END;
$$;

-- The public check. Only name, course and date, only for a valid certificate and only with its exact id.
CREATE OR REPLACE FUNCTION public.verify_certificate(p_id uuid)
RETURNS TABLE (participant_name text, course_title text, issued_on date)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT c.participant_name, c.course_title, c.issued_on
    FROM certificates c WHERE c.id = p_id AND c.revoked_at IS NULL;
$$;

REVOKE EXECUTE ON FUNCTION public._course_completed(uuid, uuid), public._issue_certificate(uuid, uuid, uuid),
  public.certificate_on_progress(), public.certificate_on_refund() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.claim_my_certificate(uuid), public.set_certificate(uuid, uuid, boolean),
  public.verify_certificate(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public._course_completed(uuid, uuid), public._issue_certificate(uuid, uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.claim_my_certificate(uuid), public.set_certificate(uuid, uuid, boolean) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.verify_certificate(uuid) TO anon, authenticated, service_role;

-- ── The automatic email "course completed" uses the same rule ───────────────────
-- Before, a participant without coaching never counted as finished in a course with coaching lessons.
CREATE OR REPLACE FUNCTION public._email_automations_due()
RETURNS TABLE (automation_id uuid, user_id uuid, ref_id uuid, ref_date date, due_at timestamptz, starts_at timestamptz, attempts integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH occurrences AS (
    SELECT a.id AS automation_id, e.user_id, e.course_id AS ref_id, DATE '1970-01-01' AS ref_date,
           e.enrolled_at + make_interval(hours => a.offset_hours) AS due_at, NULL::timestamptz AS starts_at, a.enabled_at
      FROM email_automations a
      JOIN enrollments e ON a.trigger_type = 'enrolled' AND (a.course_id IS NULL OR a.course_id = e.course_id)
     WHERE a.enabled AND e.payment_status IN ('free', 'paid', 'invoiced')
    UNION ALL
    SELECT a.id, d.user_id, d.course_id, DATE '1970-01-01',
           d.completed_at + make_interval(hours => a.offset_hours), NULL, a.enabled_at
      FROM email_automations a
      JOIN (
        SELECT e.user_id, e.course_id, max(lp.completed_at) AS completed_at
          FROM enrollments e
          JOIN modules m ON m.course_id = e.course_id
          JOIN lessons l ON l.module_id = m.id
               AND (l.content_type IS DISTINCT FROM 'coaching' OR e.purchase_type = 'bundle')
          LEFT JOIN lesson_progress lp ON lp.lesson_id = l.id AND lp.user_id = e.user_id
         WHERE e.payment_status IN ('free', 'paid', 'invoiced')
         GROUP BY e.user_id, e.course_id
        HAVING count(DISTINCT l.id) = count(DISTINCT lp.lesson_id)
      ) d ON a.trigger_type = 'course_completed' AND (a.course_id IS NULL OR a.course_id = d.course_id)
     WHERE a.enabled
    UNION ALL
    SELECT a.id, s.user_id, s.event_id, s.event_date,
           t.starts_at - make_interval(hours => a.offset_hours), t.starts_at, a.enabled_at
      FROM email_automations a
      JOIN event_signups s ON a.trigger_type = 'before_event' AND (a.event_id IS NULL OR a.event_id = s.event_id)
      JOIN events ev ON ev.id = s.event_id AND ev.is_published
      -- The date that was signed up for with the event's clock time, as in get_event_reminders.
      CROSS JOIN LATERAL (SELECT (s.event_date + (ev.start_time AT TIME ZONE 'Europe/Stockholm')::time)
                                 AT TIME ZONE 'Europe/Stockholm' AS starts_at) t
     WHERE a.enabled AND s.payment_status = 'paid' AND t.starts_at > now()
       AND NOT EXISTS (SELECT 1 FROM event_exceptions x WHERE x.event_id = s.event_id AND x.exception_date = s.event_date)
  )
  SELECT o.automation_id, o.user_id, o.ref_id, o.ref_date, o.due_at, o.starts_at, COALESCE(l.attempts, 0)
    FROM occurrences o
    JOIN profiles p ON p.id = o.user_id AND p.email IS NOT NULL AND p.email <> ''
    LEFT JOIN email_automation_log l ON l.automation_id = o.automation_id AND l.user_id = o.user_id
         AND l.ref_id = o.ref_id AND l.ref_date = o.ref_date
   WHERE o.due_at <= now()
     AND o.due_at > now() - interval '48 hours'
     AND o.due_at >= o.enabled_at
     -- New, or refused by the mail provider less than three times (then again after an hour).
     AND (l.id IS NULL OR (l.status = 'failed' AND l.attempts < 3 AND l.updated_at < now() - interval '55 minutes'));
$$;

INSERT INTO public.admin_settings (key, value) VALUES ('schema_version', '20261223240000')
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
