-- Rules that were only kept by the pages, and now also hold in the database:
--
--  1. Cohorts can be read for published courses, one's own courses and by admin. Before, all cohorts could be read.
--  2. Self-enrollment on a free course gives an ordinary enrollment, from now on and in an open cohort.
--  3. A participant can only sign up for an event on a date when it is held, and not for one that has been.
--
-- No existing rows are changed.

-- ── 1. Cohorts ───────────────────────────────────────────────────────────────
-- Admin (cohorts_admin) and instructors (their own courses) have policies of their own.
DROP POLICY IF EXISTS cohorts_select ON public.cohorts;
CREATE POLICY cohorts_select ON public.cohorts
  FOR SELECT TO anon, authenticated
  USING (EXISTS (SELECT 1 FROM public.courses c WHERE c.id = cohorts.course_id AND c.is_published));

-- A participant keeps their cohort's name and dates when the course is unpublished. Through a function, like
-- my_course_ids(): the policies of cohorts and enrollments would otherwise ask each other in a circle.
CREATE OR REPLACE FUNCTION public.my_cohort_ids() RETURNS uuid[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce(array_agg(DISTINCT e.cohort_id), '{}') FROM public.enrollments e WHERE e.user_id = (SELECT auth.uid());
$$;
REVOKE ALL ON FUNCTION public.my_cohort_ids() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_cohort_ids() TO authenticated, service_role;

DROP POLICY IF EXISTS cohorts_select_participant ON public.cohorts;
CREATE POLICY cohorts_select_participant ON public.cohorts
  FOR SELECT TO authenticated
  USING (id = ANY ((SELECT public.my_cohort_ids())::uuid[]));

-- ── 2. Self-enrollment ───────────────────────────────────────────────────────
-- now() is the start of the transaction, the same as the column's default: another date is refused.
DROP POLICY IF EXISTS "Användare anmäler sig till gratiskurser" ON public.enrollments;
CREATE POLICY "Användare anmäler sig till gratiskurser" ON public.enrollments
  FOR INSERT TO authenticated
  WITH CHECK (
    (SELECT auth.uid()) = user_id
    AND payment_status = 'free'
    AND purchase_type = 'course'
    AND enrolled_at = now()
    AND amount_paid_cents = 0
    AND paid_at IS NULL
    AND stripe_session_id IS NULL
    AND stripe_payment_intent_id IS NULL
    AND welcome_email_sent_at IS NULL
    AND removed_at IS NULL
    AND removed_by IS NULL
    AND status_before_removal IS NULL
    AND EXISTS (
      SELECT 1 FROM public.courses c
      WHERE c.id = enrollments.course_id AND c.is_free = true AND c.is_published = true
    )
    AND EXISTS (
      SELECT 1 FROM public.cohorts ch
      WHERE ch.id = enrollments.cohort_id AND ch.course_id = enrollments.course_id AND ch.enrollment_open
    )
  );

-- ── 3. Event dates ───────────────────────────────────────────────────────────
-- The same steps as event_last_date() and src/lib/eventOccurrences.ts: 7, 14 or 28 days from the first date.
CREATE OR REPLACE FUNCTION public.event_is_held_on(e public.events, p_date date) RETURNS boolean
LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT CASE
    WHEN e.event_type <> 'recurring' THEN p_date = d.first
    ELSE p_date >= d.first
         AND (p_date - d.first) % (CASE e.recurrence_rule WHEN 'biweekly' THEN 14 WHEN 'monthly' THEN 28 ELSE 7 END) = 0
         AND p_date <= coalesce(public.event_last_date(e), p_date)
  END
  FROM (SELECT (e.start_time AT TIME ZONE 'Europe/Stockholm')::date AS first) d;
$$;
REVOKE ALL ON FUNCTION public.event_is_held_on(public.events, date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.event_is_held_on(public.events, date) TO service_role;

-- The function from the base schema, with the date check added after the check of an ended series.
CREATE OR REPLACE FUNCTION public.enforce_event_capacity() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_event public.events;
  v_last  date;
  v_count int;
BEGIN
  SELECT * INTO v_event
  FROM public.events WHERE id = NEW.event_id
  FOR UPDATE;

  -- Recurring series that has ended: no signups after the last occurrence
  IF v_event.event_type = 'recurring' THEN
    v_last := public.event_last_date(v_event);
    IF v_last IS NOT NULL AND NEW.event_date > v_last THEN
      RAISE EXCEPTION 'Träffserien har avslutats.' USING ERRCODE = 'P0001', HINT = 'event_ended';
    END IF;
  END IF;

  -- Participants, directly or through the checkout. Admin may add someone afterwards.
  IF auth.role() IN ('anon', 'authenticated', 'service_role') AND NOT public.is_admin() THEN
    IF NOT public.event_is_held_on(v_event, NEW.event_date) THEN
      RAISE EXCEPTION 'The event is not held on that date.' USING ERRCODE = 'P0001', HINT = 'event_date_invalid';
    END IF;
    IF NEW.event_date < (now() AT TIME ZONE 'Europe/Stockholm')::date THEN
      RAISE EXCEPTION 'The event has been held.' USING ERRCODE = 'P0001', HINT = 'event_ended';
    END IF;
  END IF;

  IF v_event.max_participants IS NULL THEN
    RETURN NEW;
  END IF;

  -- An existing row for the same user (e.g. upsert from checkout) takes no new seat
  IF EXISTS (
    SELECT 1 FROM public.event_signups
    WHERE event_id = NEW.event_id AND event_date = NEW.event_date AND user_id = NEW.user_id
  ) THEN
    RETURN NEW;
  END IF;

  SELECT count(*) INTO v_count
  FROM public.event_signups
  WHERE event_id = NEW.event_id
    AND event_date = NEW.event_date
    AND payment_status = 'paid';

  IF v_count >= v_event.max_participants THEN
    RAISE EXCEPTION 'Träffen är fullbokad.' USING ERRCODE = 'P0001', HINT = 'event_full';
  END IF;

  RETURN NEW;
END;
$$;

INSERT INTO public.admin_settings (key, value) VALUES ('schema_version', '20261228110000')
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
