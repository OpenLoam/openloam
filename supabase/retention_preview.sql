-- How many event sign-ups and service bookings would the retention job delete?
--
-- The numbers are what is due for deletion today. The job runs once a night and takes at most 10,000 rows per
-- table and run, so a larger number is spread over several nights.
--
-- Read-only: a single SELECT that changes nothing. Run it in the SQL Editor. It needs the migration
-- 20261229110000_keep_paid_signups.sql (the column earlier_purchases). It shows only counts and dates, no
-- personal data. The marked queries are the same as in the latest migration (checked by src/test/retentionPurge.test.ts).

WITH signups AS (
  -- <expired event sign-ups>
  SELECT s.id,
         (s.payment_status = 'refunded'
          OR s.amount_paid_cents > 0
          OR s.withdrawal_consent_at IS NOT NULL
          OR s.earlier_purchases IS NOT NULL
          OR (s.stripe_session_id IS NOT NULL AND s.payment_status <> 'pending')
          OR EXISTS (SELECT 1 FROM public.payments p
                     WHERE p.stripe_session_id = s.stripe_session_id
                       AND p.status NOT IN ('pending', 'failed', 'expired'))) AS is_purchase,
         COALESCE(e.event_type <> 'recurring'
                  AND (GREATEST(e.start_time, e.end_time) AT TIME ZONE 'Europe/Stockholm')::date >= cutoff.day, false) AS is_moved
  FROM public.event_signups s
  JOIN public.events e ON e.id = s.event_id
  CROSS JOIN (SELECT ((now() AT TIME ZONE 'Europe/Stockholm')::date - interval '12 months')::date AS day) AS cutoff
  WHERE s.event_date < cutoff.day
  -- </expired event sign-ups>
), bookings AS (
  -- <expired service bookings>
  SELECT b.id
  FROM public.service_bookings b
  WHERE COALESCE(b.booked_at, b.created_at) IS NOT NULL
    AND COALESCE(b.booked_at,
                 GREATEST(b.created_at,
                          (SELECT max(GREATEST(sp.created_at, sp.paid_at)) FROM public.service_purchases sp
                           WHERE sp.user_id = b.user_id AND sp.service_id = b.service_id
                             AND sp.payment_status IN ('paid', 'invoiced', 'refunded'))))
        < now() - interval '3 years'
  -- </expired service bookings>
), rows AS (
  SELECT 1 AS nr, s.event_date AS day
  FROM public.event_signups s JOIN signups x ON x.id = s.id AND NOT x.is_purchase AND NOT x.is_moved
  UNION ALL
  SELECT 2, s.event_date
  FROM public.event_signups s JOIN signups x ON x.id = s.id AND x.is_purchase
  UNION ALL
  SELECT 3, s.event_date
  FROM public.event_signups s JOIN signups x ON x.id = s.id AND x.is_moved AND NOT x.is_purchase
  UNION ALL
  SELECT 4, s.event_date
  FROM public.event_signups s WHERE s.id NOT IN (SELECT id FROM signups)
  UNION ALL
  SELECT 5, COALESCE(b.booked_at, b.created_at)::date
  FROM public.service_bookings b WHERE b.id IN (SELECT id FROM bookings)
  UNION ALL
  SELECT 6, COALESCE(b.booked_at, b.created_at)::date
  FROM public.service_bookings b WHERE b.id NOT IN (SELECT id FROM bookings)
)
SELECT w.what, count(r.nr) AS row_count, min(r.day) AS oldest, max(r.day) AS newest
FROM (VALUES (1, 'event sign-ups: WILL BE DELETED'),
             (2, 'event sign-ups: past the limit, kept because of a purchase'),
             (3, 'event sign-ups: past the limit, kept because the event now has a later date'),
             (4, 'event sign-ups: newer, kept'),
             (5, 'service bookings: WILL BE DELETED'),
             (6, 'service bookings: newer or without a date, kept')) AS w(nr, what)
LEFT JOIN rows r ON r.nr = w.nr
GROUP BY w.nr, w.what
ORDER BY w.nr;
