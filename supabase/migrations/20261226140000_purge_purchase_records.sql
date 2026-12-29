-- purchase records are deleted when the accounting years have passed (GDPR art. 5.1 e). Part of the
-- nightly purge, purge_expired_data().
--
-- THIS MIGRATION DELETES NOTHING, AND NEITHER DOES THE NIGHTLY JOB AFTER IT. The deletion is off until an admin
-- switches it on: admin_settings.purchase_retention must be exactly {"v":1,"enabled":true,"years":N} with a whole
-- number N from 7 to 50. A missing or broken value, another version or fewer than 7 years = off, nothing is
-- deleted. (admin_settings.retention falls back to defaults instead; accounting records must not.)
-- Admin -> Settings shows the count and asks before it is switched on. The same count in the SQL Editor,
-- read-only:  SELECT * FROM public._purchase_purge_counts(7);
--
-- Decisions (2026-12-25): the years are counted from the end of the calendar year, so a purchase in 2026 is
-- kept through 2033 and goes in 2034; the number of years is a setting, 7 by default.
--
-- Which date: the latest one the record has (ordered, paid, refunded, invoice sent or cancelled, date of the event).
-- Year end: the record's date is read in Swedish time and today's date in UTC. Swedish time is ahead, so
-- around New Year both choices keep the record longer, never shorter.
--
-- What happens to each kind:
--   payments             deleted, whatever the status: a checkout that is still "pending" after 7 years is abandoned
--                        (Stripe sessions live for 24 hours). Gives no access to anything.
--   service_purchases    deleted. But a paid purchase is also what gives the buyer access to the service: while
--                        the account exists the row stays with service, person, status and dates, and amounts,
--                        Stripe ids, coupon and invoice details are cleared. It goes after the account is deleted.
--                        A cleared invoice purchase has the company name '' instead of NULL: stripe-webhook uses
--                        NULL to tell card purchases from invoices when a purchase of the same service is refunded.
--                        The view invoice_orders leaves these rows out.
--   enrollment_invoices  deleted. The access is in enrollments, which is not touched: it is not an accounting
--                        record (20261214100000) and goes with the account.
--   event_signups        those that belong to a purchase (the others go after 12 months) are deleted, also when
--                        the account exists: the event was at least 7 years ago.
--   instructor_statements  deleted. Its fees stay as "paid": while the enrolment exists the row in
--                        instructor_fees is what stops the same enrolment from being billed twice.
--   instructor_fees      deleted when paid or credited and the enrolment is gone.
-- Never deleted, however old: an invoice that is not paid or cancelled, a fee that is not billed, a sign-up for an
-- event that has been moved to a later date, and every status this file does not know. They are counted as "keep".
-- A purchase is kept as long as its payment is, so a late refund keeps both.
--
-- Not touched: enrolments, progress, certificates, coupons (only a counter, no list of uses) and everything in Stripe.
-- Disputes are not stored here. Of several partial refunds only the first one's date is known.
-- At most 10,000 rows per table and night. A run that changed something is written to purchase_purge_log.

-- ── 1. When a payment was refunded ───────────────────────────────────────────
-- Was not stored anywhere. A trigger, so that it holds for create-refund, the webhook and SQL alike.
ALTER TABLE public.payments ADD COLUMN IF NOT EXISTS refunded_at timestamptz;
COMMENT ON COLUMN public.payments.refunded_at IS
  'When the row became refunded (#626), set by a trigger. Refunds from before 20261226140000 have the time of that migration: the refund was made then at the latest.';

CREATE OR REPLACE FUNCTION public.set_payment_refunded_at() RETURNS trigger
LANGUAGE plpgsql SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.status <> 'refunded' THEN
    NEW.refunded_at := now();  -- also when the row was refunded once before
  ELSE
    NEW.refunded_at := COALESCE(NEW.refunded_at, now());
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.set_payment_refunded_at() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_payment_refunded_at() TO service_role;

DROP TRIGGER IF EXISTS payments_set_refunded_at ON public.payments;
CREATE TRIGGER payments_set_refunded_at
  BEFORE INSERT OR UPDATE ON public.payments
  FOR EACH ROW WHEN (NEW.status = 'refunded')
  EXECUTE FUNCTION public.set_payment_refunded_at();

UPDATE public.payments SET refunded_at = now() WHERE status = 'refunded' AND refunded_at IS NULL;

-- ── 2. A paid fee may outlive its statement ──────────────────────────────────
ALTER TABLE public.instructor_fees DROP CONSTRAINT IF EXISTS instructor_fees_statement_status;
ALTER TABLE public.instructor_fees ADD CONSTRAINT instructor_fees_statement_status CHECK (
  CASE status WHEN 'billed' THEN statement_id IS NOT NULL
              WHEN 'paid'   THEN true
              ELSE statement_id IS NULL END
);

-- ── 2b. The view invoice_orders: without cleared invoice purchases ────────────
-- One condition is changed in the view as it is now, instead of a copy of the whole view: a copy would undo
-- other changes to it. Stops the migration if the condition is not found exactly once.
DO $do$
DECLARE
  v_def  text := pg_get_viewdef('public.invoice_orders'::regclass);
  v_old  text := '(sp.invoice_company_name IS NOT NULL)';
  v_new  text := '(sp.invoice_company_name <> ''''::text)';
BEGIN
  IF position(v_new IN v_def) > 0 THEN RETURN; END IF;
  IF length(v_def) - length(replace(v_def, v_old, '')) <> length(v_old) THEN
    RAISE EXCEPTION 'invoice_orders does not look as expected';
  END IF;
  EXECUTE 'CREATE OR REPLACE VIEW public.invoice_orders WITH (security_invoker = true) AS ' || replace(v_def, v_old, v_new);
END
$do$;

-- ── 3. The setting and the limit ─────────────────────────────────────────────
-- NULL = off. Keep in sync with src/lib/purchaseRetention.ts.
CREATE OR REPLACE FUNCTION public._purchase_retention_years()
RETURNS integer
LANGUAGE plpgsql STABLE SET search_path = public
AS $$
DECLARE
  v jsonb;
BEGIN
  BEGIN
    SELECT value::jsonb INTO v FROM public.admin_settings WHERE key = 'purchase_retention';
  EXCEPTION WHEN others THEN
    RETURN NULL;
  END;
  IF v IS NULL OR jsonb_typeof(v) <> 'object'
     OR v->'v' IS DISTINCT FROM '1'::jsonb
     OR v->'enabled' IS DISTINCT FROM 'true'::jsonb
     OR jsonb_typeof(v->'years') IS DISTINCT FROM 'number'
     OR v->>'years' !~ '^\d{1,2}$' THEN
    RETURN NULL;
  END IF;
  RETURN CASE WHEN (v->>'years')::integer BETWEEN 7 AND 50 THEN (v->>'years')::integer END;
END;
$$;

-- Records from before this moment may go. NULL (nothing may go) for a number of years outside 7-50.
CREATE OR REPLACE FUNCTION public._purchase_cutoff(p_years integer, p_now timestamptz DEFAULT now())
RETURNS timestamptz
LANGUAGE sql STABLE SET search_path = public
AS $$
  SELECT CASE WHEN p_years BETWEEN 7 AND 50 THEN
    make_timestamptz(EXTRACT(year FROM p_now AT TIME ZONE 'UTC')::integer - p_years, 1, 1, 0, 0, 0, 'Europe/Stockholm')
  END;
$$;

-- ── 4. The records from before the limit, and what to do with them ───────────
-- The only place that decides it: the count and the deletion both read this. row_id is the row's ctid: it
-- only identifies the row while it is unchanged, so the deletion locks the rows and asks again.
CREATE OR REPLACE FUNCTION public._old_purchase_records(p_cutoff timestamptz)
RETURNS TABLE (kind text, action text, row_id tid, last_event timestamptz)
LANGUAGE sql STABLE SET search_path = public
AS $$
  WITH kept_payments AS (
    SELECT p.stripe_session_id
      FROM public.payments p
     WHERE p.stripe_session_id IS NOT NULL
       AND GREATEST(p.created_at, p.completed_at, p.refunded_at) >= p_cutoff
  ), records AS (
    SELECT 'payments' AS kind, 'delete' AS action, p.ctid AS row_id,
           GREATEST(p.created_at, p.completed_at, p.refunded_at) AS last_event
      FROM public.payments p
    UNION ALL
    SELECT 'service_purchases',
           CASE WHEN sp.payment_status = 'paid' AND sp.user_id IS NOT NULL THEN 'clear'
                WHEN sp.payment_status IN ('paid', 'refunded', 'cancelled', 'pending') THEN 'delete'
                ELSE 'keep' END,
           sp.ctid,
           GREATEST(sp.created_at, sp.paid_at, sp.cancelled_at, sp.invoice_sent_at::timestamp AT TIME ZONE 'Europe/Stockholm')
      FROM public.service_purchases sp
     WHERE NOT EXISTS (SELECT 1 FROM kept_payments k WHERE k.stripe_session_id = sp.stripe_session_id)
       -- Already cleared, and the account still exists.
       AND NOT (sp.payment_status = 'paid' AND sp.user_id IS NOT NULL
                AND num_nonnulls(sp.stripe_session_id, sp.stripe_payment_intent_id, sp.amount_paid_cents,
                                 NULLIF(sp.invoice_company_name, ''), sp.invoice_org_nr, sp.invoice_address, sp.invoice_email,
                                 sp.invoice_reference, sp.invoice_country, sp.invoice_number, sp.invoice_sent_at,
                                 sp.net_amount_cents, sp.tax_rate, sp.tax_amount_cents, sp.tax_name,
                                 sp.coupon_code, sp.discount_cents, sp.coupon_id) = 0)
    UNION ALL
    -- The status as in the view invoice_orders: from the enrolment until the invoice is detached.
    SELECT 'enrollment_invoices',
           CASE WHEN ei.cancelled_at IS NOT NULL
                  OR CASE WHEN ei.detached_at IS NOT NULL THEN ei.payment_status
                          WHEN e.payment_status = 'removed' THEN e.status_before_removal
                          ELSE e.payment_status END IN ('paid', 'cancelled')
                THEN 'delete' ELSE 'keep' END,
           ei.ctid,
           GREATEST(ei.created_at, ei.cancelled_at, ei.paid_at, ei.invoice_sent_at::timestamp AT TIME ZONE 'Europe/Stockholm',
                    CASE WHEN ei.cancelled_at IS NULL THEN e.paid_at END)
      FROM public.enrollment_invoices ei
      LEFT JOIN public.enrollments e ON e.id = ei.enrollment_id AND ei.detached_at IS NULL
    UNION ALL
    SELECT 'event_signups', CASE WHEN x.is_moved THEN 'keep' ELSE 'delete' END, s.ctid,
           GREATEST(s.created_at, s.event_date::timestamp AT TIME ZONE 'Europe/Stockholm')
      FROM public._expired_event_signups() x
      JOIN public.event_signups s ON s.id = x.id
     WHERE x.is_purchase
       AND NOT EXISTS (SELECT 1 FROM kept_payments k WHERE k.stripe_session_id = s.stripe_session_id)
    UNION ALL
    SELECT 'instructor_statements', CASE WHEN st.status IN ('paid', 'cancelled') THEN 'delete' ELSE 'keep' END, st.ctid,
           GREATEST(st.created_at, st.paid_at, st.cancelled_at, st.invoice_sent_at::timestamp AT TIME ZONE 'Europe/Stockholm')
      FROM public.instructor_statements st
    UNION ALL
    SELECT 'instructor_fees', CASE WHEN f.status IN ('paid', 'credited') THEN 'delete' ELSE 'keep' END, f.ctid,
           GREATEST(f.created_at, f.credited_at, st.created_at, st.paid_at,
                    st.invoice_sent_at::timestamp AT TIME ZONE 'Europe/Stockholm')
      FROM public.instructor_fees f
      LEFT JOIN public.instructor_statements st ON st.id = f.statement_id
     -- A settled fee whose enrolment exists is not listed: it stays, see the header. A billed one is
     -- already counted through its statement.
     WHERE f.status = 'pending' OR (f.status IN ('paid', 'credited') AND f.enrollment_id IS NULL)
  )
  -- No limit or no date at all: the comparison is NULL and the record stays.
  SELECT r.kind, r.action, r.row_id, r.last_event FROM records r WHERE r.last_event < p_cutoff;
$$;

-- ── 5. The count ─────────────────────────────────────────────────────────────
-- Read-only, for the SQL Editor and for the function below. Counts and dates only, no personal data.
CREATE OR REPLACE FUNCTION public._purchase_purge_counts(p_years integer)
RETURNS TABLE (kind text, action text, row_count bigint, oldest date, newest date)
LANGUAGE plpgsql STABLE SET search_path = public
AS $$
DECLARE
  v_cutoff timestamptz := public._purchase_cutoff(p_years);
BEGIN
  IF v_cutoff IS NULL THEN
    RAISE EXCEPTION 'The number of years must be between 7 and 50' USING ERRCODE = '22023';
  END IF;
  RETURN QUERY
  SELECT w.kind, w.action, count(r.kind),
         (min(r.last_event) AT TIME ZONE 'Europe/Stockholm')::date, (max(r.last_event) AT TIME ZONE 'Europe/Stockholm')::date
    FROM (VALUES (1, 'payments', 'delete'), (2, 'service_purchases', 'delete'), (3, 'service_purchases', 'clear'),
                 (4, 'enrollment_invoices', 'delete'), (5, 'event_signups', 'delete'),
                 (6, 'instructor_statements', 'delete'), (7, 'instructor_fees', 'delete'),
                 (8, 'service_purchases', 'keep'), (9, 'enrollment_invoices', 'keep'), (10, 'event_signups', 'keep'),
                 (11, 'instructor_statements', 'keep'), (12, 'instructor_fees', 'keep')) AS w(nr, kind, action)
    LEFT JOIN public._old_purchase_records(v_cutoff) r ON r.kind = w.kind AND r.action = w.action
   GROUP BY w.nr, w.kind, w.action
   ORDER BY w.nr;
END;
$$;

CREATE OR REPLACE FUNCTION public.preview_purchase_purge(p_years integer)
RETURNS TABLE (kind text, action text, row_count bigint, oldest date, newest date)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY SELECT * FROM public._purchase_purge_counts(p_years);
END;
$$;

-- ── 6. What the purge has done ───────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.purchase_purge_log (
  id      uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ran_at  timestamptz NOT NULL DEFAULT now(),
  years   integer NOT NULL,
  result  jsonb NOT NULL
);
COMMENT ON TABLE public.purchase_purge_log IS
  'One row per night that deleted purchase records (#626): the number of rows per table, no personal data. Written by _purge_purchase_records().';
ALTER TABLE public.purchase_purge_log ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS purchase_purge_log_select_admin ON public.purchase_purge_log;
CREATE POLICY purchase_purge_log_select_admin ON public.purchase_purge_log
  FOR SELECT TO authenticated USING ((SELECT public.is_admin()));
REVOKE ALL ON TABLE public.purchase_purge_log FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.purchase_purge_log TO authenticated;
GRANT ALL ON TABLE public.purchase_purge_log TO service_role;

-- ── 7. The deletion ──────────────────────────────────────────────────────────
-- Internal, only called by purge_expired_data().
CREATE OR REPLACE FUNCTION public._purge_purchase_records()
RETURNS jsonb
LANGUAGE plpgsql SET search_path = public
AS $$
DECLARE
  v_years  integer := public._purchase_retention_years();
  v_cutoff timestamptz;
  v_rows   tid[];
  v_kind   text;
  v_action text;
  v_count  integer;
  v_total  integer := 0;
  v_result jsonb := '{}'::jsonb;
BEGIN
  IF v_years IS NULL THEN
    RETURN jsonb_build_object('enabled', false);
  END IF;
  v_cutoff := public._purchase_cutoff(v_years);

  -- Statements before fees: a paid fee does not need its statement, but a billed one does.
  FOR v_kind, v_action IN VALUES
    ('payments', 'delete'), ('service_purchases', 'delete'), ('service_purchases', 'clear'), ('enrollment_invoices', 'delete'),
    ('event_signups', 'delete'), ('instructor_statements', 'delete'), ('instructor_fees', 'delete')
  LOOP
    v_rows := ARRAY(SELECT r.row_id FROM public._old_purchase_records(v_cutoff) r
                     WHERE r.kind = v_kind AND r.action = v_action LIMIT 10000);
    -- Lock them and look again, in case one was changed (an invoice marked as paid, a refund) just now.
    -- A row that somebody else has locked waits until the next night.
    EXECUTE format('SELECT ARRAY(SELECT ctid FROM public.%I WHERE ctid = ANY ($1) FOR UPDATE SKIP LOCKED)', v_kind) INTO v_rows USING v_rows;
    v_rows := ARRAY(SELECT r.row_id FROM public._old_purchase_records(v_cutoff) r
                     WHERE r.kind = v_kind AND r.action = v_action AND r.row_id = ANY (v_rows));
    IF v_action = 'delete' THEN
      EXECUTE format('DELETE FROM public.%I WHERE ctid = ANY ($1)', v_kind) USING v_rows;
    ELSE
      UPDATE public.service_purchases
         SET stripe_session_id = NULL, stripe_payment_intent_id = NULL, amount_paid_cents = NULL,
             invoice_company_name = CASE WHEN invoice_company_name IS NOT NULL THEN '' END, invoice_org_nr = NULL, invoice_address = NULL, invoice_email = NULL,
             invoice_reference = NULL, invoice_country = NULL, invoice_number = NULL, invoice_sent_at = NULL,
             net_amount_cents = NULL, tax_rate = NULL, tax_amount_cents = NULL, tax_name = NULL,
             coupon_code = NULL, discount_cents = NULL, coupon_id = NULL
       WHERE ctid = ANY (v_rows);
    END IF;
    GET DIAGNOSTICS v_count = ROW_COUNT;
    v_total := v_total + v_count;
    v_result := v_result || jsonb_build_object(v_kind || CASE v_action WHEN 'delete' THEN '_deleted' ELSE '_cleared' END, v_count);
  END LOOP;

  IF v_total > 0 THEN
    INSERT INTO public.purchase_purge_log (years, result) VALUES (v_years, v_result);
  END IF;
  RETURN jsonb_build_object('enabled', true, 'years', v_years) || v_result;
END;
$$;

REVOKE ALL ON FUNCTION public._purchase_retention_years()              FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._purchase_cutoff(integer, timestamptz)   FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._old_purchase_records(timestamptz)       FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._purchase_purge_counts(integer)          FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._purge_purchase_records()                FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.preview_purchase_purge(integer)          FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public._purchase_retention_years()            TO service_role;
GRANT EXECUTE ON FUNCTION public._purchase_cutoff(integer, timestamptz) TO service_role;
GRANT EXECUTE ON FUNCTION public._old_purchase_records(timestamptz)     TO service_role;
GRANT EXECUTE ON FUNCTION public._purchase_purge_counts(integer)        TO service_role;
GRANT EXECUTE ON FUNCTION public._purge_purchase_records()              TO service_role;
GRANT EXECUTE ON FUNCTION public.preview_purchase_purge(integer)        TO authenticated, service_role;

-- ── 8. The nightly purge: the same as in 20261225140000 plus the purchase records ─────
CREATE OR REPLACE FUNCTION public.purge_expired_data()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_leads_months integer := public._retention_months('leadsMonths', 24);
  v_logs_months  integer := public._retention_months('logsMonths', 12);
  v_lead_cutoff  timestamptz := now() - make_interval(months => v_leads_months);
  v_log_cutoff   timestamptz := now() - make_interval(months => v_logs_months);
  v_leads_deleted    integer;
  v_leads_anonymized integer;
  v_sent_emails      integer;
  v_drip             integer;
  v_event            integer;
  v_signups          integer;
  v_signups_kept     integer;
  v_signups_moved    integer;
  v_bookings         integer;
  v_bookings_undated integer;
  v_purchases        jsonb;
BEGIN
  -- Leads without activity are deleted (see the header for what is exempt).
  DELETE FROM public.campaign_leads
  WHERE created_at < v_lead_cutoff
    AND campaign_unsubscribed_at IS NULL
    AND user_id IS NULL
    AND NOT subscribed_to_newsletter;
  GET DIAGNOSTICS v_leads_deleted = ROW_COUNT;

  -- Unsubscribed leads: only the block is kept.
  -- Campaign unsubscribe only sets campaign_unsubscribed_at; a lead that still has newsletter consent
  -- keeps receiving newsletters (send-email), so it is left alone.
  UPDATE public.campaign_leads
  SET name = NULL,
      user_id = NULL,
      freebie_enrollment_status = NULL
  WHERE campaign_unsubscribed_at IS NOT NULL
    AND NOT subscribed_to_newsletter
    AND created_at < v_lead_cutoff
    AND campaign_unsubscribed_at < v_lead_cutoff
    AND (name IS NOT NULL OR user_id IS NOT NULL OR freebie_enrollment_status IS NOT NULL);
  GET DIAGNOSTICS v_leads_anonymized = ROW_COUNT;

  -- Email and reminder logs.
  DELETE FROM public.sent_emails WHERE sent_at < v_log_cutoff;
  GET DIAGNOSTICS v_sent_emails = ROW_COUNT;
  DELETE FROM public.drip_reminder_sent WHERE sent_at < v_log_cutoff;
  GET DIAGNOSTICS v_drip = ROW_COUNT;
  -- inactivity_reminder_sent is deliberately NOT purged: get_inactivity_reminders allows at most one
  -- reminder per (user, course) ever (primary key + NOT EXISTS without time limit), so deleting the
  -- row would let the same person get the reminder again. It goes away with the account/course.
  DELETE FROM public.event_reminder_sent WHERE sent_at < v_log_cutoff;
  GET DIAGNOSTICS v_event = ROW_COUNT;

  -- Event sign-ups and service bookings (#592). At most 10,000 rows per table and run; the rest go the next night.
  DELETE FROM public.event_signups
  WHERE id IN (SELECT x.id FROM public._expired_event_signups() x WHERE NOT x.is_purchase AND NOT x.is_moved LIMIT 10000);
  GET DIAGNOSTICS v_signups = ROW_COUNT;
  SELECT count(*) INTO v_signups_kept FROM public._expired_event_signups() x WHERE x.is_purchase;
  SELECT count(*) INTO v_signups_moved FROM public._expired_event_signups() x WHERE x.is_moved AND NOT x.is_purchase;
  DELETE FROM public.service_bookings
  WHERE id IN (SELECT x.id FROM public._expired_service_bookings() x LIMIT 10000);
  GET DIAGNOSTICS v_bookings = ROW_COUNT;
  SELECT count(*) INTO v_bookings_undated FROM public.service_bookings WHERE booked_at IS NULL AND created_at IS NULL;

  -- Purchase records after 7 years or more (#626): only when an admin has switched it on.
  v_purchases := public._purge_purchase_records();

  RETURN jsonb_build_object(
    'leads_months', v_leads_months,
    'logs_months', v_logs_months,
    'leads_deleted', v_leads_deleted,
    'leads_anonymized', v_leads_anonymized,
    'sent_emails_deleted', v_sent_emails,
    'drip_reminder_sent_deleted', v_drip,
    'event_reminder_sent_deleted', v_event,
    'event_signups_deleted', v_signups,
    'event_signups_kept_as_purchase', v_signups_kept,
    'event_signups_kept_moved_event', v_signups_moved,
    'service_bookings_deleted', v_bookings,
    'service_bookings_without_date', v_bookings_undated,
    'purchases', v_purchases
  );
END
$$;

COMMENT ON FUNCTION public.purge_expired_data() IS
  'Purges leads and email/reminder logs according to admin_settings.retention (#371), event sign-ups after 12 months and service bookings after 3 years (#592), and purchase records if admin_settings.purchase_retention says so (#626). Only service_role (retention-purge).';

REVOKE ALL ON FUNCTION public.purge_expired_data() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.purge_expired_data() TO service_role;

INSERT INTO public.admin_settings (key, value) VALUES ('schema_version', '20261226140000')
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
