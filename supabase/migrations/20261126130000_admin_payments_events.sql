-- Admin → Payments: show event purchases with the event's title.
--
-- get_admin_payments only joined courses and services, so item_title was NULL for
-- purchase_type = 'event'. payments has no event_id, but the event purchase's event_signups row
-- shares stripe_session_id with the payments row (create-event-checkout-session writes both),
-- so the event is found through it. The date (event_date) is added to the title.
--
-- Signature, return type, SECURITY DEFINER, search_path, admin guard and GRANT are unchanged
-- compared with 20261121100000_init.sql. Only item_title and a LATERAL join are new.

CREATE OR REPLACE FUNCTION public.get_admin_payments()
RETURNS TABLE(
  id uuid, user_id uuid, course_id uuid, service_id uuid,
  stripe_session_id text, stripe_payment_intent_id text, purchase_type text,
  amount_cents integer, currency text, status text,
  created_at timestamp with time zone, completed_at timestamp with time zone,
  user_email text, display_name text, item_title text, admin_note text,
  coupon_code text, discount_cents integer, original_amount_cents integer,
  customer_type text
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.profiles WHERE profiles.id = auth.uid() AND is_admin = TRUE
  ) THEN
    RAISE EXCEPTION 'Unauthorized';
  END IF;

  RETURN QUERY
  SELECT
    p.id,
    p.user_id,
    p.course_id,
    p.service_id,
    p.stripe_session_id,
    p.stripe_payment_intent_id,
    p.purchase_type,
    p.amount_cents,
    p.currency,
    p.status,
    p.created_at,
    p.completed_at,
    p.user_email,
    pr.name::text                      AS display_name,
    COALESCE(
      c.title,
      s.title,
      CASE WHEN ev.title IS NOT NULL
           THEN ev.title || ' (' || ev.event_date::text || ')'
      END
    )                                  AS item_title,
    p.admin_note,
    p.coupon_code,
    COALESCE(p.discount_cents, 0)      AS discount_cents,
    p.original_amount_cents,
    p.customer_type
  FROM public.payments p
  LEFT JOIN public.profiles pr ON pr.id = p.user_id
  LEFT JOIN public.courses   c ON  c.id = p.course_id
  LEFT JOIN public.services  s ON  s.id = p.service_id
  LEFT JOIN LATERAL (
    SELECT e.title, es.event_date
    FROM public.event_signups es
    JOIN public.events e ON e.id = es.event_id
    WHERE p.purchase_type = 'event'
      AND es.stripe_session_id = p.stripe_session_id
    LIMIT 1
  ) ev ON TRUE
  ORDER BY p.created_at DESC;
END;
$$;

ALTER FUNCTION public.get_admin_payments() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.get_admin_payments() FROM PUBLIC, anon;
GRANT ALL ON FUNCTION public.get_admin_payments() TO authenticated, service_role;

INSERT INTO public.admin_settings (key, value) VALUES ('schema_version', '20261126130000')
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
