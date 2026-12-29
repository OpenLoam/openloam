-- Meeting and booking links, step 1 of 2: hand them out through a function.
--
-- events.location_url, services.booking_url, services.cal_link_company and courses.coaching_cal_url are
-- given to those who may use them. Step 2 (20261225120100) hides the columns. Between the two the site must
-- run the version that calls this function: see "Order when upgrading" in docs/self-hosting.md.
--
-- Who gets a link (always decided by auth.uid(), never by a parameter):
--   event    a confirmed signup (free or paid) for a date that is not over
--   service  free and published: everyone. Otherwise a paid or invoiced purchase
--   course   an active enrollment with coaching, or the course's instructor
--   admin    everything

CREATE OR REPLACE FUNCTION public.get_meeting_links(p_kind text, p_ids uuid[] DEFAULT NULL)
RETURNS TABLE(item_id uuid, url text, company_url text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT e.id, e.location_url, NULL::text
  FROM public.events e
  WHERE p_kind = 'event'
    AND (p_ids IS NULL OR e.id = ANY (p_ids))
    AND ((SELECT public.is_admin()) OR EXISTS (
      SELECT 1 FROM public.event_signups s
      WHERE s.event_id = e.id
        AND s.user_id = (SELECT auth.uid())
        AND s.payment_status = 'paid'
        -- One day of margin: an event can run past midnight.
        AND s.event_date >= (now() AT TIME ZONE 'Europe/Stockholm')::date - 1
    ))
  UNION ALL
  SELECT s.id, s.booking_url, s.cal_link_company
  FROM public.services s
  WHERE p_kind = 'service'
    AND (p_ids IS NULL OR s.id = ANY (p_ids))
    AND ((SELECT public.is_admin())
      OR (s.is_published AND coalesce(s.price_cents, 0) <= 0 AND coalesce(s.price_company_cents, 0) <= 0)
      OR EXISTS (
        SELECT 1 FROM public.service_purchases p
        WHERE p.service_id = s.id
          AND p.user_id = (SELECT auth.uid())
          AND p.payment_status IN ('paid', 'invoiced')
      ))
  UNION ALL
  SELECT c.id, c.coaching_cal_url, NULL::text
  FROM public.courses c
  WHERE p_kind = 'course'
    AND (p_ids IS NULL OR c.id = ANY (p_ids))
    AND ((SELECT public.is_admin())
      OR c.id = ANY ((SELECT public.my_course_ids())::uuid[])
      OR EXISTS (
        SELECT 1 FROM public.enrollments en
        WHERE en.course_id = c.id
          AND en.user_id = (SELECT auth.uid())
          AND en.purchase_type = 'bundle'
          AND en.payment_status IN ('free', 'paid', 'invoiced')
      ))
$$;

REVOKE ALL ON FUNCTION public.get_meeting_links(text, uuid[]) FROM PUBLIC;
-- anon too: free services show their calendar to visitors.
GRANT EXECUTE ON FUNCTION public.get_meeting_links(text, uuid[]) TO anon, authenticated, service_role;

-- The service page shows the choice private/company when there is a company calendar. Visitors may know
-- that it exists, not its address.
ALTER TABLE public.services ADD COLUMN IF NOT EXISTS has_company_calendar boolean
  GENERATED ALWAYS AS (coalesce(cal_link_company, '') <> '') STORED;

INSERT INTO public.admin_settings (key, value) VALUES ('schema_version', '20261225120000')
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
