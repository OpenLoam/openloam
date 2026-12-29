-- #393 (participant admin stage 4, part 1): instructors as customers, fee per participant.
-- Plan: docs/plan-participant-admin.md. Part 1 = fees, statements and payment by invoice.
-- Card payment (Stripe) comes in part 2.
--
-- 1. courses.billed_instructor_id: the instructor billed for the course's enrollments. NULL = no
--    fee (the site owner's own courses). Only admin sets it (and only to an instructor who is
--    linked to the course); an instructor who duplicates an own course billed to themselves gets
--    the copy billed the same way (decision in the plan, question 8). If the instructor is removed from the course
--    the value is cleared.
-- 2. profiles.instructor_fee_cents: an own price per instructor (NULL = the standard price in
--    admin_settings.instructor_billing, 0 = no fee). Set only via the RPC set_instructor_fee.
-- 3. instructor_fees: one row per enrollment (enrollment_id unique), created by a trigger when the enrollment becomes
--    active (free/paid/invoiced) in a billed course while the fee is switched on. Amount and currency
--    are stored when the row is created. If the enrollment becomes inactive within creditDays ⇒ credited; if it becomes active again
--    ⇒ pending again (the same row, no new fee). Enrollments from before the switch-on give no fee.
-- 4. instructor_statements: a statement the instructor creates (via the edge function
--    create-instructor-statement) of fees whose credit period has passed. Paid by invoice:
--    status invoiced ⇒ admin marks invoiced/paid or cancels (the fees become pending again).
-- 5. The view invoice_orders gets the statements (kind = 'instructor_fee') and the column fee_count last.
--
-- Reading: the instructor reads their own fees and statements, admin everything. No write policy:
-- only the trigger, the SECURITY DEFINER RPCs and service_role write.

-- ── 1. The setting (admin_settings.instructor_billing) in SQL ────────────────
-- The same rules as parseInstructorBilling in src/lib/instructorBilling.ts (keep in sync):
-- missing/broken/unknown version ⇒ off; feeCents integer 0–10 000 000; currency three letters (otherwise SEK);
-- creditDays integer 0–365 (otherwise 14); pricesIncludeTax only when explicitly true.
CREATE OR REPLACE FUNCTION public._instructor_billing()
RETURNS TABLE (enabled boolean, fee_cents integer, currency text, credit_days integer, prices_include_tax boolean)
LANGUAGE plpgsql
STABLE
SET search_path = public
AS $$
DECLARE
  v_raw text;
  v jsonb;
BEGIN
  enabled := false; fee_cents := 0; currency := 'SEK'; credit_days := 14; prices_include_tax := false;
  SELECT s.value INTO v_raw FROM public.admin_settings s WHERE s.key = 'instructor_billing';
  IF v_raw IS NULL THEN RETURN NEXT; RETURN; END IF;
  BEGIN
    v := v_raw::jsonb;
  EXCEPTION WHEN others THEN
    RETURN NEXT; RETURN;
  END;
  IF jsonb_typeof(v) <> 'object' OR v->'v' IS DISTINCT FROM '1'::jsonb THEN RETURN NEXT; RETURN; END IF;

  IF jsonb_typeof(v->'feeCents') = 'number' AND (v->>'feeCents') ~ '^\d{1,8}$'
     AND (v->>'feeCents')::integer <= 10000000 THEN
    fee_cents := (v->>'feeCents')::integer;
  END IF;
  IF jsonb_typeof(v->'currency') = 'string' AND upper(v->>'currency') ~ '^[A-Z]{3}$' THEN
    currency := upper(v->>'currency');
  END IF;
  IF jsonb_typeof(v->'creditDays') = 'number' AND (v->>'creditDays') ~ '^\d{1,3}$'
     AND (v->>'creditDays')::integer <= 365 THEN
    credit_days := (v->>'creditDays')::integer;
  END IF;
  prices_include_tax := v->'pricesIncludeTax' = 'true'::jsonb;
  enabled := v->'enabled' = 'true'::jsonb;
  RETURN NEXT;
END;
$$;

REVOKE ALL ON FUNCTION public._instructor_billing() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._instructor_billing() TO service_role;

-- ── 2. Columns ───────────────────────────────────────────────────────────────
ALTER TABLE public.courses
  ADD COLUMN IF NOT EXISTS billed_instructor_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL;
COMMENT ON COLUMN public.courses.billed_instructor_id IS
  'Utbildaren som betalar avgift per anmälan (#393). NULL = ingen avgift. Bara admin ändrar.';
CREATE INDEX IF NOT EXISTS courses_billed_instructor_id_idx ON public.courses (billed_instructor_id);

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS instructor_fee_cents integer CHECK (instructor_fee_cents IS NULL OR instructor_fee_cents BETWEEN 0 AND 10000000);
COMMENT ON COLUMN public.profiles.instructor_fee_cents IS
  'Eget pris per anmälan för utbildaren (#393). NULL = standardpriset, 0 = ingen avgift. Sätts via set_instructor_fee.';

-- ── 3. Protection for billed_instructor_id ───────────────────────────────────
-- Service role is let through. Admin: on INSERT only NULL (the link does not exist yet), on UPDATE only
-- NULL or an instructor linked to the course. Others: on INSERT the value is set by the trigger
-- (an own copy of a course billed to themselves ⇒ the same billing), on UPDATE a change is denied.
CREATE OR REPLACE FUNCTION public.set_course_billed_instructor()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := (SELECT auth.uid());
BEGIN
  IF v_uid IS NULL THEN
    RETURN NEW;
  END IF;

  IF public.is_admin() THEN
    IF NEW.billed_instructor_id IS NULL THEN RETURN NEW; END IF;
    IF TG_OP = 'UPDATE' AND NEW.billed_instructor_id IS NOT DISTINCT FROM OLD.billed_instructor_id THEN
      RETURN NEW;
    END IF;
    IF TG_OP = 'INSERT' OR NOT EXISTS (
      SELECT 1 FROM public.course_instructors ci
       WHERE ci.course_id = NEW.id AND ci.user_id = NEW.billed_instructor_id
    ) THEN
      RAISE EXCEPTION 'Den debiterade utbildaren måste vara kopplad till kursen.'
        USING ERRCODE = '23514', HINT = 'billed_not_instructor';
    END IF;
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    NEW.billed_instructor_id := CASE
      WHEN NEW.source_course_id IS NOT NULL AND EXISTS (
        SELECT 1 FROM public.courses src
         WHERE src.id = NEW.source_course_id AND src.billed_instructor_id = v_uid
      ) THEN v_uid
      ELSE NULL
    END;
    RETURN NEW;
  END IF;

  IF NEW.billed_instructor_id IS DISTINCT FROM OLD.billed_instructor_id THEN
    RAISE EXCEPTION 'Otillåtet: debiterad utbildare kan bara ändras av admin.'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.set_course_billed_instructor() FROM PUBLIC, anon, authenticated;
GRANT ALL ON FUNCTION public.set_course_billed_instructor() TO service_role;

DROP TRIGGER IF EXISTS courses_set_billed_instructor ON public.courses;
CREATE TRIGGER courses_set_billed_instructor
  BEFORE INSERT OR UPDATE OF billed_instructor_id ON public.courses
  FOR EACH ROW EXECUTE FUNCTION public.set_course_billed_instructor();

-- If the billed instructor is removed from the course ⇒ nobody is billed any more.
CREATE OR REPLACE FUNCTION public.clear_course_billed_instructor()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  UPDATE public.courses SET billed_instructor_id = NULL
   WHERE id = OLD.course_id AND billed_instructor_id = OLD.user_id;
  RETURN OLD;
END;
$$;

REVOKE ALL ON FUNCTION public.clear_course_billed_instructor() FROM PUBLIC, anon, authenticated;
GRANT ALL ON FUNCTION public.clear_course_billed_instructor() TO service_role;

DROP TRIGGER IF EXISTS course_instructors_clear_billed ON public.course_instructors;
CREATE TRIGGER course_instructors_clear_billed
  AFTER DELETE ON public.course_instructors
  FOR EACH ROW EXECUTE FUNCTION public.clear_course_billed_instructor();

-- ── 4. Tables ────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.instructor_statements (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  instructor_id         uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at            timestamptz NOT NULL DEFAULT now(),
  status                text NOT NULL CHECK (status IN ('open', 'invoiced', 'paid', 'cancelled')),
  payment_method        text NOT NULL CHECK (payment_method IN ('card', 'invoice')),
  fee_count             integer NOT NULL CHECK (fee_count > 0),
  currency              text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  net_amount_cents      integer NOT NULL CHECK (net_amount_cents >= 0),
  tax_rate              numeric(5,2) NOT NULL DEFAULT 0 CHECK (tax_rate >= 0 AND tax_rate <= 100),
  tax_amount_cents      integer NOT NULL DEFAULT 0 CHECK (tax_amount_cents >= 0),
  tax_name              text,
  stripe_session_id     text,
  invoice_company_name  text,
  invoice_org_nr        text,
  invoice_address       text,
  invoice_email         text,
  invoice_reference     text,
  invoice_number        text,
  invoice_sent_at       date,
  paid_at               timestamptz,
  amount_paid_cents     integer,
  cancelled_at          timestamptz,
  CONSTRAINT instructor_statements_invoice_details CHECK (
    payment_method <> 'invoice'
    OR (invoice_company_name IS NOT NULL AND invoice_org_nr IS NOT NULL
        AND invoice_address IS NOT NULL AND invoice_email IS NOT NULL)
  )
);

COMMENT ON TABLE public.instructor_statements IS
  'Summering av utbildaravgifter (#393). Skapas av create-instructor-statement, ändras bara via admin-RPC:er.';

CREATE INDEX IF NOT EXISTS instructor_statements_instructor_idx ON public.instructor_statements (instructor_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.instructor_fees (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  enrollment_id  uuid UNIQUE REFERENCES public.enrollments(id) ON DELETE SET NULL,
  instructor_id  uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  course_id      uuid REFERENCES public.courses(id) ON DELETE SET NULL,
  user_id        uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  amount_cents   integer NOT NULL CHECK (amount_cents > 0),
  currency       text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  status         text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'credited', 'billed', 'paid')),
  statement_id   uuid REFERENCES public.instructor_statements(id) ON DELETE SET NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  credited_at    timestamptz,
  CONSTRAINT instructor_fees_statement_status CHECK (
    (status IN ('billed', 'paid')) = (statement_id IS NOT NULL)
  )
);

COMMENT ON TABLE public.instructor_fees IS
  'Avgift per anmälan i en kurs med debiterad utbildare (#393). Skapas av trigger på enrollments.';

CREATE INDEX IF NOT EXISTS instructor_fees_instructor_idx ON public.instructor_fees (instructor_id, status);
CREATE INDEX IF NOT EXISTS instructor_fees_statement_idx ON public.instructor_fees (statement_id);

ALTER TABLE public.instructor_fees ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.instructor_statements ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Utbildare läser egna avgifter, admin alla" ON public.instructor_fees;
CREATE POLICY "Utbildare läser egna avgifter, admin alla" ON public.instructor_fees
  FOR SELECT TO authenticated
  USING (instructor_id = (SELECT auth.uid()) OR (SELECT public.is_admin()));

DROP POLICY IF EXISTS "Utbildare läser egna summeringar, admin alla" ON public.instructor_statements;
CREATE POLICY "Utbildare läser egna summeringar, admin alla" ON public.instructor_statements
  FOR SELECT TO authenticated
  USING (instructor_id = (SELECT auth.uid()) OR (SELECT public.is_admin()));

REVOKE ALL ON TABLE public.instructor_fees, public.instructor_statements FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.instructor_fees, public.instructor_statements TO authenticated;
GRANT ALL ON TABLE public.instructor_fees, public.instructor_statements TO service_role;

-- ── 5. Fee when an enrollment becomes active, credit when it stops being active ─
-- Errors here must never stop an enrollment (stripe-webhook, invoice, manual add): they are caught and logged.
CREATE OR REPLACE FUNCTION public.track_instructor_fee()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_active  text[] := ARRAY['free', 'paid', 'invoiced'];
  v_now     boolean := NEW.payment_status = ANY (v_active);
  v_before  boolean := TG_OP = 'UPDATE' AND OLD.payment_status = ANY (v_active);
  v_cfg     record;
  v_instr   uuid;
  v_fee     integer;
BEGIN
  IF v_now = v_before THEN
    RETURN NULL;
  END IF;

  BEGIN
    SELECT * INTO v_cfg FROM public._instructor_billing();

    IF v_now THEN
      -- Active again after a credit: the same row becomes pending again (no new fee).
      UPDATE public.instructor_fees
         SET status = 'pending', credited_at = NULL
       WHERE enrollment_id = NEW.id AND status = 'credited';
      IF FOUND THEN RETURN NULL; END IF;

      IF NOT v_cfg.enabled THEN RETURN NULL; END IF;
      SELECT c.billed_instructor_id INTO v_instr FROM public.courses c WHERE c.id = NEW.course_id;
      IF v_instr IS NULL THEN RETURN NULL; END IF;
      SELECT COALESCE(p.instructor_fee_cents, v_cfg.fee_cents) INTO v_fee
        FROM public.profiles p WHERE p.id = v_instr;
      IF v_fee IS NULL OR v_fee <= 0 THEN RETURN NULL; END IF;

      INSERT INTO public.instructor_fees (enrollment_id, instructor_id, course_id, user_id, amount_cents, currency)
      VALUES (NEW.id, v_instr, NEW.course_id, NEW.user_id, v_fee, v_cfg.currency)
      ON CONFLICT (enrollment_id) DO NOTHING;
    ELSE
      UPDATE public.instructor_fees
         SET status = 'credited', credited_at = now()
       WHERE enrollment_id = NEW.id
         AND status = 'pending'
         AND created_at > now() - make_interval(days => v_cfg.credit_days);
    END IF;
  EXCEPTION WHEN others THEN
    RAISE WARNING 'track_instructor_fee (anmälan %): % %', NEW.id, SQLSTATE, SQLERRM;
  END;
  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.track_instructor_fee() FROM PUBLIC, anon, authenticated;
GRANT ALL ON FUNCTION public.track_instructor_fee() TO service_role;

DROP TRIGGER IF EXISTS enrollments_track_instructor_fee ON public.enrollments;
CREATE TRIGGER enrollments_track_instructor_fee
  AFTER INSERT OR UPDATE OF payment_status ON public.enrollments
  FOR EACH ROW EXECUTE FUNCTION public.track_instructor_fee();

-- ── 6. Own price per instructor (admin) ──────────────────────────────────────
CREATE OR REPLACE FUNCTION public.set_instructor_fee(p_user uuid, p_fee_cents integer)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;
  IF p_fee_cents IS NOT NULL AND (p_fee_cents < 0 OR p_fee_cents > 10000000) THEN
    RAISE EXCEPTION 'Ogiltigt belopp' USING ERRCODE = '22023';
  END IF;
  UPDATE public.profiles SET instructor_fee_cents = p_fee_cents WHERE id = p_user;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Användaren finns inte' USING ERRCODE = 'P0002';
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.set_instructor_fee(uuid, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_instructor_fee(uuid, integer) TO authenticated, service_role;

-- ── 7. Create a statement (only edge function/service_role) ──────────────────
-- Takes the instructor's pending fees in the setting's currency whose credit period has passed. The tax
-- comes from the tax profile (the edge function sends rate and name; 0 when no tax applies).
-- pricesIncludeTax: the fee includes tax (the net is calculated), otherwise the tax is added.
-- Errors with hint: nothing_to_bill, not_supported.
CREATE OR REPLACE FUNCTION public.create_instructor_statement(
  p_instructor      uuid,
  p_method          text,
  p_tax_rate        numeric,
  p_tax_name        text,
  p_company_name    text DEFAULT NULL,
  p_org_nr          text DEFAULT NULL,
  p_address         text DEFAULT NULL,
  p_email           text DEFAULT NULL,
  p_reference       text DEFAULT NULL
) RETURNS TABLE (
  statement_id uuid, fee_count integer, currency text,
  net_amount_cents integer, tax_rate numeric, tax_amount_cents integer
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_cfg    record;
  v_rate   numeric := GREATEST(COALESCE(p_tax_rate, 0), 0);
  v_ids    uuid[];
  v_sum    bigint;
  v_net    integer;
  v_tax    integer;
  v_id     uuid;
BEGIN
  IF p_method IS DISTINCT FROM 'invoice' THEN
    RAISE EXCEPTION 'Betalsättet stöds inte' USING ERRCODE = '22023', HINT = 'not_supported';
  END IF;
  IF v_rate > 100 THEN
    RAISE EXCEPTION 'Ogiltig skattesats' USING ERRCODE = '22023';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('instructor_statement:' || p_instructor::text, 0));
  SELECT * INTO v_cfg FROM public._instructor_billing();

  SELECT array_agg(f.id), sum(f.amount_cents)
    INTO v_ids, v_sum
    FROM public.instructor_fees f
   WHERE f.instructor_id = p_instructor
     AND f.status = 'pending'
     AND f.currency = v_cfg.currency
     AND f.created_at <= now() - make_interval(days => v_cfg.credit_days);

  IF v_ids IS NULL OR v_sum IS NULL OR v_sum <= 0 THEN
    RAISE EXCEPTION 'Inga avgifter att summera' USING ERRCODE = 'P0001', HINT = 'nothing_to_bill';
  END IF;

  IF v_cfg.prices_include_tax THEN
    v_net := round(v_sum * 100 / (100 + v_rate));
    v_tax := v_sum - v_net;
  ELSE
    v_net := v_sum;
    v_tax := round(v_sum * v_rate / 100);
  END IF;

  INSERT INTO public.instructor_statements (
    instructor_id, status, payment_method, fee_count, currency, net_amount_cents, tax_rate, tax_amount_cents,
    tax_name, invoice_company_name, invoice_org_nr, invoice_address, invoice_email, invoice_reference
  ) VALUES (
    p_instructor, 'invoiced', 'invoice', cardinality(v_ids), v_cfg.currency, v_net, v_rate, v_tax,
    NULLIF(btrim(p_tax_name), ''), p_company_name, p_org_nr, p_address, p_email, NULLIF(btrim(p_reference), '')
  ) RETURNING id INTO v_id;

  UPDATE public.instructor_fees SET status = 'billed', statement_id = v_id WHERE id = ANY (v_ids);

  RETURN QUERY SELECT v_id, cardinality(v_ids), v_cfg.currency, v_net, v_rate, v_tax;
END;
$$;

REVOKE ALL ON FUNCTION public.create_instructor_statement(uuid, text, numeric, text, text, text, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_instructor_statement(uuid, text, numeric, text, text, text, text, text, text) TO service_role;

-- ── 8. Admin RPCs for statements paid by invoice ─────────────────────────────
CREATE OR REPLACE FUNCTION public.mark_instructor_statement_sent(
  p_statement_id uuid, p_invoice_number text DEFAULT NULL, p_sent_at date DEFAULT NULL
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;
  UPDATE public.instructor_statements
     SET invoice_number  = NULLIF(btrim(p_invoice_number), ''),
         invoice_sent_at = COALESCE(p_sent_at, current_date)
   WHERE id = p_statement_id AND status = 'invoiced';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Summeringen finns inte eller är inte obetald' USING ERRCODE = 'P0002';
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.mark_instructor_statement_paid(p_statement_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;
  UPDATE public.instructor_statements
     SET status = 'paid', paid_at = now(), amount_paid_cents = net_amount_cents + tax_amount_cents
   WHERE id = p_statement_id AND status = 'invoiced';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Summeringen finns inte eller är inte obetald' USING ERRCODE = 'P0002';
  END IF;
  UPDATE public.instructor_fees SET status = 'paid' WHERE statement_id = p_statement_id;
END;
$$;

-- Cancel: the fees become pending again and can be included in a new statement.
CREATE OR REPLACE FUNCTION public.cancel_instructor_statement(p_statement_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;
  UPDATE public.instructor_statements
     SET status = 'cancelled', cancelled_at = now()
   WHERE id = p_statement_id AND status IN ('open', 'invoiced');
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Summeringen finns inte eller är inte obetald' USING ERRCODE = 'P0002';
  END IF;
  UPDATE public.instructor_fees SET status = 'pending', statement_id = NULL WHERE statement_id = p_statement_id;
END;
$$;

REVOKE ALL ON FUNCTION public.mark_instructor_statement_sent(uuid, text, date) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.mark_instructor_statement_paid(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.cancel_instructor_statement(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mark_instructor_statement_sent(uuid, text, date) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.mark_instructor_statement_paid(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.cancel_instructor_statement(uuid) TO authenticated, service_role;

-- ── 9. The view invoice_orders: instructors' statements too ─────────────────
-- The same columns as before in the same order (CREATE OR REPLACE VIEW requires it) plus fee_count last.
-- Only statements paid by invoice. RLS on instructor_statements applies (security_invoker).
CREATE OR REPLACE VIEW public.invoice_orders WITH (security_invoker = true) AS
  SELECT
    'service'::text AS kind,
    'service'::text AS purchase_type,
    sp.id,
    sp.user_id,
    NULL::uuid AS course_id,
    sp.created_at,
    sp.payment_status,
    sp.currency_paid,
    sp.invoice_company_name,
    sp.invoice_org_nr,
    sp.invoice_address,
    sp.invoice_email,
    sp.invoice_reference,
    sp.invoice_number,
    sp.invoice_sent_at,
    sp.net_amount_cents,
    sp.tax_rate,
    sp.tax_amount_cents,
    sp.tax_name,
    sp.coupon_code,
    sp.discount_cents,
    sp.paid_at,
    sp.amount_paid_cents,
    s.title AS item_title,
    NULL::integer AS fee_count
  FROM public.service_purchases sp
  LEFT JOIN public.services s ON s.id = sp.service_id
  WHERE sp.invoice_company_name IS NOT NULL
  UNION ALL
  SELECT
    'course'::text,
    e.purchase_type,
    e.id,
    e.user_id,
    e.course_id,
    ei.created_at,
    CASE WHEN ei.cancelled_at IS NOT NULL THEN 'cancelled'
         WHEN e.payment_status = 'removed' THEN e.status_before_removal
         ELSE e.payment_status END,
    e.currency_paid,
    ei.invoice_company_name,
    ei.invoice_org_nr,
    ei.invoice_address,
    ei.invoice_email,
    ei.invoice_reference,
    ei.invoice_number,
    ei.invoice_sent_at,
    ei.net_amount_cents,
    ei.tax_rate,
    ei.tax_amount_cents,
    ei.tax_name,
    ei.coupon_code,
    ei.discount_cents,
    CASE WHEN ei.cancelled_at IS NULL THEN e.paid_at END,
    CASE WHEN ei.cancelled_at IS NULL THEN e.amount_paid_cents END,
    c.title,
    NULL::integer
  FROM public.enrollment_invoices ei
  JOIN public.enrollments e ON e.id = ei.enrollment_id
  JOIN public.courses c ON c.id = e.course_id
  UNION ALL
  SELECT
    'instructor_fee'::text,
    'instructor_fee'::text,
    st.id,
    st.instructor_id,
    NULL::uuid,
    st.created_at,
    st.status,
    st.currency,
    st.invoice_company_name,
    st.invoice_org_nr,
    st.invoice_address,
    st.invoice_email,
    st.invoice_reference,
    st.invoice_number,
    st.invoice_sent_at,
    st.net_amount_cents,
    st.tax_rate,
    st.tax_amount_cents,
    st.tax_name,
    NULL::text,
    0,
    st.paid_at,
    st.amount_paid_cents,
    NULL::text,
    st.fee_count
  FROM public.instructor_statements st
  WHERE st.payment_method = 'invoice';

REVOKE ALL ON TABLE public.invoice_orders FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.invoice_orders TO authenticated, service_role;

INSERT INTO public.admin_settings (key, value) VALUES ('schema_version', '20261212120000')
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
