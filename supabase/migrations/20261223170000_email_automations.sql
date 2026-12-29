-- automatic emails. A rule says what starts it, how long to wait and which template to send.
-- The edge function email-automations runs the rules once an hour (pg_cron) and is the only one that sends.
--
-- Guarantees that live here, not in the code that sends:
--  * Switching a rule on never reaches back: only what falls due after enabled_at counts.
--  * The same person never gets the same rule twice for the same course or event date: the row in
--    email_automation_log is written (claimed) before the send. If the send is interrupted the row stays
--    as 'sending' and is not repeated, since nobody knows whether the mail went out.
--  * At most daily_limit mails per 24 hours (admin_settings.email_automations, default 50).

CREATE TABLE IF NOT EXISTS public.email_automations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 120),
  trigger_type text NOT NULL CHECK (trigger_type IN ('enrolled', 'course_completed', 'before_event')),
  -- Hours after the enrolment/completion, or before the event starts. At most a year.
  offset_hours integer NOT NULL DEFAULT 0 CHECK (offset_hours BETWEEN 0 AND 8760),
  -- NULL = every course / every event.
  course_id uuid REFERENCES public.courses(id) ON DELETE CASCADE,
  event_id uuid REFERENCES public.events(id) ON DELETE CASCADE,
  -- A template that a rule uses cannot be deleted.
  template_id uuid NOT NULL REFERENCES public.email_templates(id) ON DELETE RESTRICT,
  enabled boolean NOT NULL DEFAULT false,
  enabled_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT email_automations_target_check CHECK (
    (trigger_type = 'before_event' AND course_id IS NULL AND offset_hours >= 1)
    OR (trigger_type <> 'before_event' AND event_id IS NULL)
  )
);

CREATE TABLE IF NOT EXISTS public.email_automation_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  automation_id uuid NOT NULL REFERENCES public.email_automations(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  -- The course or the event, and for events the date that was signed up for.
  ref_id uuid NOT NULL,
  ref_date date NOT NULL DEFAULT '1970-01-01',
  status text NOT NULL DEFAULT 'sending' CHECK (status IN ('sending', 'sent', 'failed', 'skipped')),
  attempts integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (automation_id, user_id, ref_id, ref_date)
);
CREATE INDEX IF NOT EXISTS email_automation_log_recent ON public.email_automation_log (updated_at);
CREATE INDEX IF NOT EXISTS email_automation_log_user ON public.email_automation_log (user_id);

ALTER TABLE public.email_automations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.email_automation_log ENABLE ROW LEVEL SECURITY;

-- enabled_at is set here, never by the caller. A change of when or to whom the rule applies counts as
-- switching it on anew, so that a shorter wait does not suddenly reach people from last month.
CREATE OR REPLACE FUNCTION public.email_automations_set_enabled_at() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF NOT NEW.enabled THEN
    NEW.enabled_at := NULL;
  ELSIF TG_OP = 'INSERT' OR NOT OLD.enabled
     OR (NEW.trigger_type, NEW.offset_hours, NEW.course_id, NEW.event_id)
        IS DISTINCT FROM (OLD.trigger_type, OLD.offset_hours, OLD.course_id, OLD.event_id) THEN
    NEW.enabled_at := now();
  ELSE
    NEW.enabled_at := OLD.enabled_at;
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.email_automations_set_enabled_at() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE TRIGGER email_automations_enabled_at
  BEFORE INSERT OR UPDATE ON public.email_automations
  FOR EACH ROW EXECUTE FUNCTION public.email_automations_set_enabled_at();

DROP POLICY IF EXISTS "Admin reads automations" ON public.email_automations;
DROP POLICY IF EXISTS "Admin creates automations" ON public.email_automations;
DROP POLICY IF EXISTS "Admin updates automations" ON public.email_automations;
DROP POLICY IF EXISTS "Admin deletes automations" ON public.email_automations;
DROP POLICY IF EXISTS "Admin reads the automation log" ON public.email_automation_log;
CREATE POLICY "Admin reads automations" ON public.email_automations
  FOR SELECT TO authenticated USING ((SELECT public.is_admin()));
CREATE POLICY "Admin creates automations" ON public.email_automations
  FOR INSERT TO authenticated WITH CHECK ((SELECT public.is_admin()));
CREATE POLICY "Admin updates automations" ON public.email_automations
  FOR UPDATE TO authenticated USING ((SELECT public.is_admin())) WITH CHECK ((SELECT public.is_admin()));
CREATE POLICY "Admin deletes automations" ON public.email_automations
  FOR DELETE TO authenticated USING ((SELECT public.is_admin()));
-- The log is written only by the functions below (service_role).
CREATE POLICY "Admin reads the automation log" ON public.email_automation_log
  FOR SELECT TO authenticated USING ((SELECT public.is_admin()));

GRANT SELECT, INSERT, UPDATE, DELETE ON public.email_automations TO authenticated;
GRANT SELECT ON public.email_automation_log TO authenticated;
GRANT ALL ON public.email_automations, public.email_automation_log TO service_role;

-- Everything that is due now and has not been handled. Late by at most 48 hours (a stopped job or a full
-- daily limit); after that a mail about something that just happened is no longer relevant.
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

CREATE OR REPLACE FUNCTION public._email_automations_limit() RETURNS integer
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE v integer;
BEGIN
  SELECT (value::jsonb ->> 'daily_limit')::integer INTO v FROM admin_settings WHERE key = 'email_automations';
  RETURN LEAST(GREATEST(COALESCE(v, 50), 0), 10000);
EXCEPTION WHEN OTHERS THEN
  RETURN 50; -- broken setting
END;
$$;

CREATE OR REPLACE FUNCTION public._email_automations_used() RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT count(*)::integer FROM email_automation_log
   WHERE status IN ('sending', 'sent') AND updated_at > now() - interval '24 hours';
$$;

-- Reserves the next mails and returns what is needed to send them. Two runs at the same time cannot
-- reserve the same mail (unique key), nor together exceed the daily limit (lock).
CREATE OR REPLACE FUNCTION public.claim_email_automations(p_limit integer DEFAULT 100)
RETURNS TABLE (log_id uuid, automation_id uuid, trigger_type text, template_id uuid, user_id uuid, email text,
               unsubscribe_token uuid, preferred_language text, ref_id uuid, starts_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
#variable_conflict use_column
DECLARE v_room integer;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('email_automations'));
  v_room := LEAST(GREATEST(COALESCE(p_limit, 100), 0), 500, GREATEST(_email_automations_limit() - _email_automations_used(), 0));
  IF v_room = 0 THEN RETURN; END IF;

  RETURN QUERY
  WITH due AS (
    SELECT * FROM _email_automations_due() ORDER BY due_at, user_id LIMIT v_room
  ), claimed AS (
    INSERT INTO email_automation_log AS l (automation_id, user_id, ref_id, ref_date)
    SELECT d.automation_id, d.user_id, d.ref_id, d.ref_date FROM due d
    ON CONFLICT (automation_id, user_id, ref_id, ref_date)
      DO UPDATE SET status = 'sending', attempts = l.attempts + 1, updated_at = now()
      WHERE l.status = 'failed'
    RETURNING l.id, l.automation_id, l.user_id, l.ref_id, l.ref_date
  )
  SELECT c.id, a.id, a.trigger_type, a.template_id, p.id, p.email, p.unsubscribe_token, p.preferred_language, c.ref_id, d.starts_at
    FROM claimed c
    JOIN email_automations a ON a.id = c.automation_id
    JOIN profiles p ON p.id = c.user_id
    JOIN due d ON d.automation_id = c.automation_id AND d.user_id = c.user_id AND d.ref_id = c.ref_id AND d.ref_date = c.ref_date;
END;
$$;

-- The result of the send. Only rows that are still reserved can change.
CREATE OR REPLACE FUNCTION public.finish_email_automations(p_sent uuid[], p_failed uuid[], p_skipped uuid[])
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  UPDATE email_automation_log SET updated_at = now(),
    status = CASE WHEN id = ANY (p_sent) THEN 'sent' WHEN id = ANY (p_failed) THEN 'failed' ELSE 'skipped' END
   WHERE status = 'sending' AND id = ANY (p_sent || p_failed || p_skipped);
$$;

REVOKE EXECUTE ON FUNCTION public._email_automations_due(), public._email_automations_limit(), public._email_automations_used(),
  public.claim_email_automations(integer), public.finish_email_automations(uuid[], uuid[], uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._email_automations_due(), public._email_automations_limit(), public._email_automations_used(),
  public.claim_email_automations(integer), public.finish_email_automations(uuid[], uuid[], uuid[]) TO service_role;

-- Numbers for the admin list: one row per rule.
CREATE OR REPLACE FUNCTION public.email_automation_stats()
RETURNS TABLE (automation_id uuid, sent bigint, failed bigint, waiting bigint, last_sent_at timestamptz, used_today integer, daily_limit integer)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
#variable_conflict use_column
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501'; END IF;
  RETURN QUERY
  SELECT a.id, COALESCE(l.sent, 0), COALESCE(l.failed, 0), COALESCE(w.n, 0), l.last_sent_at,
         _email_automations_used(), _email_automations_limit()
    FROM email_automations a
    LEFT JOIN (SELECT automation_id, count(*) FILTER (WHERE status = 'sent') AS sent,
                      count(*) FILTER (WHERE status = 'failed') AS failed,
                      max(updated_at) FILTER (WHERE status = 'sent') AS last_sent_at
                 FROM email_automation_log GROUP BY automation_id) l ON l.automation_id = a.id
    LEFT JOIN (SELECT automation_id, count(*) AS n FROM _email_automations_due() GROUP BY automation_id) w ON w.automation_id = a.id;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.email_automation_stats() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.email_automation_stats() TO authenticated, service_role;

INSERT INTO public.admin_settings (key, value) VALUES ('schema_version', '20261223170000')
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
