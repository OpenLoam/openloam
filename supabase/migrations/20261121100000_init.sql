-- ============================================================================
-- Base schema (init) — everything a new installation needs, from scratch.
--
-- Replaces the 67 earlier migrations (2026-02-27 – 2026-11-20) and the
-- old supabase/schema.sql. Section 1 is `supabase db dump --schema public`
-- of production 2026-11-21 (production is the source of truth, not the old
-- migration files). Sections 0 and 2 are what the public dump leaves out
-- but which existed in production: extensions, the trigger on auth.users,
-- the media bucket and its policies, default privileges and cron jobs.
--
-- Production already has all of this. There the file is marked as applied with
-- `supabase migration repair` instead of being run (see supabase/README.md).
--
-- Schema version: admin_settings.schema_version = the latest migration's
-- timestamp. Every new migration must end by setting its own
-- (tested in src/test/migrations.test.ts, checked by the health check).
-- ============================================================================

-- ── 0. Extensions ──────────────────────────────────────────────────────────
CREATE EXTENSION IF NOT EXISTS "pgcrypto" WITH SCHEMA "extensions";
CREATE EXTENSION IF NOT EXISTS "uuid-ossp" WITH SCHEMA "extensions";
CREATE EXTENSION IF NOT EXISTS "pg_net" WITH SCHEMA "extensions";
CREATE EXTENSION IF NOT EXISTS "pg_cron" WITH SCHEMA "pg_catalog";

-- Exposure is opt-in: new functions/tables need explicit GRANTs
-- (CLAUDE.md, database security). Must come BEFORE section 1: the dump contains
-- only the GRANTs that exist in production, not REVOKEs against Supabase's
-- default privileges. Without this anon/authenticated get ALL on everything
-- (e.g. UPDATE on all of profiles and EXECUTE on admin functions).
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public"
  REVOKE EXECUTE ON FUNCTIONS FROM "anon", "authenticated";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public"
  REVOKE SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLES FROM "anon", "authenticated";

-- ── 1. Schema public (dump of production) ──────────────────────────────────



SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;


CREATE SCHEMA IF NOT EXISTS "public";


ALTER SCHEMA "public" OWNER TO "pg_database_owner";


COMMENT ON SCHEMA "public" IS 'standard public schema';



CREATE TYPE "public"."review_status" AS ENUM (
    'draft',
    'pending',
    'approved',
    'hidden'
);


ALTER TYPE "public"."review_status" OWNER TO "postgres";


CREATE TYPE "public"."service_type" AS ENUM (
    'coaching',
    'workshop',
    'package'
);


ALTER TYPE "public"."service_type" OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."_decrement_coupon_uses"("p_code" "text") RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
BEGIN
  UPDATE public.coupons
  SET uses_count = GREATEST(uses_count - 1, 0)
  WHERE upper(code) = upper(p_code);
END;
$$;


ALTER FUNCTION "public"."_decrement_coupon_uses"("p_code" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."_increment_coupon_uses"("p_coupon_id" "uuid") RETURNS integer
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE
  v_new_count integer;
BEGIN
  UPDATE public.coupons
  SET uses_count = uses_count + 1
  WHERE id = p_coupon_id
    AND (max_uses IS NULL OR uses_count < max_uses)
  RETURNING uses_count INTO v_new_count;

  RETURN v_new_count; -- NULL if no row was updated (max reached)
END;
$$;


ALTER FUNCTION "public"."_increment_coupon_uses"("p_coupon_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."delete_campaign"("p_id" "uuid") RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = auth.uid() AND is_admin = true) THEN
    RAISE EXCEPTION 'Åtkomst nekad';
  END IF;
  DELETE FROM public.campaigns WHERE id = p_id;
END;
$$;


ALTER FUNCTION "public"."delete_campaign"("p_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."delete_coupon"("p_id" "uuid") RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = auth.uid() AND is_admin = true) THEN
    RAISE EXCEPTION 'Åtkomst nekad';
  END IF;

  UPDATE public.coupons
  SET deleted_at = now()
  WHERE id = p_id;
END;
$$;


ALTER FUNCTION "public"."delete_coupon"("p_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."delete_user"("target_user_id" "uuid") RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
begin
  if not exists (select 1 from profiles where id = auth.uid() and is_admin = true) then
    raise exception 'Åtkomst nekad: endast administratörer kan radera användare';
  end if;
  if target_user_id = auth.uid() then
    raise exception 'Du kan inte radera ditt eget konto';
  end if;
  delete from auth.users where id = target_user_id;
end;
$$;


ALTER FUNCTION "public"."delete_user"("target_user_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."enforce_event_capacity"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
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


ALTER FUNCTION "public"."enforce_event_capacity"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."ensure_profile"() RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
BEGIN
  INSERT INTO public.profiles (id, email, name)
  SELECT 
    au.id,
    au.email,
    au.raw_user_meta_data->>'name'
  FROM auth.users au
  WHERE au.id = auth.uid()
  ON CONFLICT (id) DO NOTHING;
END;
$$;


ALTER FUNCTION "public"."ensure_profile"() OWNER TO "postgres";

SET default_tablespace = '';

SET default_table_access_method = "heap";


CREATE TABLE IF NOT EXISTS "public"."events" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "title" "text" NOT NULL,
    "title_en" "text",
    "description" "text",
    "description_en" "text",
    "event_type" "text" DEFAULT 'single'::"text" NOT NULL,
    "recurrence_rule" "text",
    "recurrence_day" integer,
    "start_time" timestamp with time zone NOT NULL,
    "end_time" timestamp with time zone,
    "duration_minutes" integer DEFAULT 60 NOT NULL,
    "location_type" "text" DEFAULT 'online'::"text" NOT NULL,
    "location_name" "text",
    "location_url" "text",
    "max_participants" integer,
    "is_published" boolean DEFAULT false NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "price_type" "text" DEFAULT 'free'::"text" NOT NULL,
    "price_cents" integer,
    "currency" "text" DEFAULT 'SEK'::"text" NOT NULL,
    "donation_url" "text",
    "recurrence_count" integer,
    "recurrence_until" "date",
    "discord_scheduled_event_id" "text",
    CONSTRAINT "events_event_type_check" CHECK (("event_type" = ANY (ARRAY['single'::"text", 'recurring'::"text"]))),
    CONSTRAINT "events_location_type_check" CHECK (("location_type" = ANY (ARRAY['online'::"text", 'physical'::"text", 'hybrid'::"text"]))),
    CONSTRAINT "events_price_type_check" CHECK (("price_type" = ANY (ARRAY['free'::"text", 'paid'::"text", 'donation'::"text"]))),
    CONSTRAINT "events_recurrence_count_check" CHECK ((("recurrence_count" IS NULL) OR ("recurrence_count" > 0))),
    CONSTRAINT "events_recurrence_day_check" CHECK ((("recurrence_day" >= 0) AND ("recurrence_day" <= 6))),
    CONSTRAINT "events_recurrence_end_one_of" CHECK ((("recurrence_count" IS NULL) OR ("recurrence_until" IS NULL))),
    CONSTRAINT "events_recurrence_rule_check" CHECK (("recurrence_rule" = ANY (ARRAY['weekly'::"text", 'biweekly'::"text", 'monthly'::"text", NULL::"text"])))
);


ALTER TABLE "public"."events" OWNER TO "postgres";


COMMENT ON COLUMN "public"."events"."recurrence_count" IS 'Antal tillfällen i serien (inkl. första). NULL = obegränsat.';



COMMENT ON COLUMN "public"."events"."recurrence_until" IS 'Sista datum (Stockholm-tid) då serien kan ha ett tillfälle. NULL = obegränsat.';



CREATE OR REPLACE FUNCTION "public"."event_last_date"("e" "public"."events") RETURNS "date"
    LANGUAGE "sql" STABLE
    SET "search_path" TO 'public'
    AS $$
  SELECT CASE
    WHEN e.event_type <> 'recurring' THEN (e.start_time AT TIME ZONE 'Europe/Stockholm')::date
    WHEN e.recurrence_until IS NOT NULL THEN e.recurrence_until
    WHEN e.recurrence_count IS NOT NULL THEN
      (e.start_time AT TIME ZONE 'Europe/Stockholm')::date
      + (e.recurrence_count - 1) * CASE e.recurrence_rule WHEN 'biweekly' THEN 14 WHEN 'monthly' THEN 28 ELSE 7 END
    ELSE NULL
  END
$$;


ALTER FUNCTION "public"."event_last_date"("e" "public"."events") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_admin_campaign_detail"("p_id" "uuid") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE
  v_campaign  jsonb;
  v_items     jsonb;
  v_emails    jsonb;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = auth.uid() AND is_admin = true) THEN
    RAISE EXCEPTION 'Åtkomst nekad';
  END IF;

  SELECT to_jsonb(c) INTO v_campaign FROM public.campaigns c WHERE c.id = p_id;
  IF v_campaign IS NULL THEN RAISE EXCEPTION 'Kampanj hittades inte'; END IF;

  SELECT COALESCE(jsonb_agg(to_jsonb(ci) ORDER BY ci.sort_order), '[]'::jsonb)
  INTO v_items
  FROM public.campaign_items ci WHERE ci.campaign_id = p_id;

  SELECT COALESCE(jsonb_agg(to_jsonb(ce) ORDER BY ce.send_at), '[]'::jsonb)
  INTO v_emails
  FROM public.campaign_emails ce WHERE ce.campaign_id = p_id;

  RETURN v_campaign || jsonb_build_object('items', v_items, 'emails', v_emails);
END;
$$;


ALTER FUNCTION "public"."get_admin_campaign_detail"("p_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_admin_campaigns"() RETURNS TABLE("id" "uuid", "name" "text", "slug" "text", "title" "text", "title_en" "text", "description" "text", "description_en" "text", "cover_image_url" "text", "coupon_id" "uuid", "coupon_code" "text", "starts_at" timestamp with time zone, "ends_at" timestamp with time zone, "status" "text", "auto_activate" boolean, "freebie_type" "text", "freebie_title" "text", "item_count" bigint, "email_count" bigint, "lead_count" bigint, "created_at" timestamp with time zone, "updated_at" timestamp with time zone)
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = auth.uid() AND is_admin = true) THEN
    RAISE EXCEPTION 'Åtkomst nekad';
  END IF;

  RETURN QUERY
  SELECT
    c.id, c.name, c.slug, c.title, c.title_en, c.description, c.description_en,
    c.cover_image_url, c.coupon_id,
    cp.code::text AS coupon_code,
    c.starts_at, c.ends_at, c.status, c.auto_activate,
    c.freebie_type, c.freebie_title,
    (SELECT COUNT(*) FROM public.campaign_items ci WHERE ci.campaign_id = c.id)  AS item_count,
    (SELECT COUNT(*) FROM public.campaign_emails ce WHERE ce.campaign_id = c.id) AS email_count,
    (SELECT COUNT(*) FROM public.campaign_leads cl WHERE cl.campaign_id = c.id)  AS lead_count,
    c.created_at, c.updated_at
  FROM public.campaigns c
  LEFT JOIN public.coupons cp ON cp.id = c.coupon_id
  ORDER BY c.created_at DESC;
END;
$$;


ALTER FUNCTION "public"."get_admin_campaigns"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_admin_coupons"() RETURNS TABLE("id" "uuid", "code" "text", "discount_type" "text", "discount_value" integer, "currency" "text", "max_uses" integer, "uses_count" integer, "valid_from" timestamp with time zone, "valid_to" timestamp with time zone, "course_ids" "uuid"[], "service_ids" "uuid"[], "purchase_types" "text"[], "min_amount_cents" integer, "campaign_name" "text", "is_active" boolean, "stripe_coupon_id" "text", "stripe_promo_id" "text", "created_at" timestamp with time zone)
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = auth.uid() AND is_admin = true) THEN
    RAISE EXCEPTION 'Åtkomst nekad';
  END IF;

  RETURN QUERY
  SELECT c.id, c.code, c.discount_type, c.discount_value, c.currency,
         c.max_uses, c.uses_count, c.valid_from, c.valid_to,
         c.course_ids, c.service_ids, c.purchase_types,
         c.min_amount_cents, c.campaign_name,
         c.is_active, c.stripe_coupon_id, c.stripe_promo_id, c.created_at
  FROM public.coupons c
  ORDER BY c.created_at DESC;
END;
$$;


ALTER FUNCTION "public"."get_admin_coupons"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_admin_payments"() RETURNS TABLE("id" "uuid", "user_id" "uuid", "course_id" "uuid", "service_id" "uuid", "stripe_session_id" "text", "stripe_payment_intent_id" "text", "purchase_type" "text", "amount_cents" integer, "currency" "text", "status" "text", "created_at" timestamp with time zone, "completed_at" timestamp with time zone, "user_email" "text", "display_name" "text", "item_title" "text", "admin_note" "text", "coupon_code" "text", "discount_cents" integer, "original_amount_cents" integer, "customer_type" "text")
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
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
    COALESCE(c.title, s.title)         AS item_title,
    p.admin_note,
    p.coupon_code,
    COALESCE(p.discount_cents, 0)      AS discount_cents,
    p.original_amount_cents,
    p.customer_type
  FROM public.payments p
  LEFT JOIN public.profiles pr ON pr.id = p.user_id
  LEFT JOIN public.courses   c ON  c.id = p.course_id
  LEFT JOIN public.services  s ON  s.id = p.service_id
  ORDER BY p.created_at DESC;
END;
$$;


ALTER FUNCTION "public"."get_admin_payments"() OWNER TO "postgres";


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
  LEFT JOIN public.enrollments e ON e.user_id = p.id
  LEFT JOIN public.courses c ON c.id = e.course_id
  LEFT JOIN public.service_purchases sp ON sp.user_id = p.id
  LEFT JOIN public.services s ON s.id = sp.service_id
  GROUP BY p.id, p.email, p.name, p.is_admin, p.created_at, au.last_sign_in_at;
END;
$$;


ALTER FUNCTION "public"."get_admin_users"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_all_reflections_for_admin"("p_admin_id" "uuid") RETURNS TABLE("id" "uuid", "lesson_id" "uuid", "user_id" "uuid", "created_at" timestamp with time zone, "visibility" "text", "response_text" "text")
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE
  v_is_admin boolean;
BEGIN
  SELECT is_admin INTO v_is_admin FROM profiles WHERE profiles.id = p_admin_id;
  IF NOT COALESCE(v_is_admin, false) THEN
    RETURN;
  END IF;

  RETURN QUERY
    SELECT
      r.id,
      r.lesson_id,
      r.user_id,
      r.created_at,
      r.visibility,
      CASE WHEN r.visibility = 'private' THEN ''::text ELSE r.response_text END AS response_text
    FROM reflections r
    ORDER BY r.created_at DESC;
END;
$$;


ALTER FUNCTION "public"."get_all_reflections_for_admin"("p_admin_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_campaign_analytics"("p_campaign_id" "uuid") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE
  v_campaign    public.campaigns%ROWTYPE;
  v_revenue     bigint := 0;
  v_purchases   bigint := 0;
  v_coupon_uses bigint := 0;
  v_leads       bigint := 0;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = auth.uid() AND is_admin = true) THEN
    RAISE EXCEPTION 'Åtkomst nekad';
  END IF;

  SELECT * INTO v_campaign FROM public.campaigns WHERE id = p_campaign_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Kampanj hittades inte'; END IF;

  -- Payments during the campaign period
  SELECT COALESCE(SUM(p.amount_cents), 0), COUNT(*)
  INTO v_revenue, v_purchases
  FROM public.payments p
  WHERE p.status = 'paid'
    AND p.created_at BETWEEN v_campaign.starts_at AND v_campaign.ends_at;

  -- Coupon redemptions
  IF v_campaign.coupon_id IS NOT NULL THEN
    SELECT COALESCE(uses_count, 0) INTO v_coupon_uses
    FROM public.coupons WHERE id = v_campaign.coupon_id;
  END IF;

  -- Leads
  SELECT COUNT(*) INTO v_leads
  FROM public.campaign_leads WHERE campaign_id = p_campaign_id;

  RETURN jsonb_build_object(
    'revenue_cents',   v_revenue,
    'purchases',       v_purchases,
    'coupon_uses',     v_coupon_uses,
    'leads',           v_leads,
    'conversion_rate', CASE WHEN v_leads > 0
                            THEN ROUND((v_purchases::numeric / v_leads::numeric) * 100, 1)
                            ELSE 0
                       END
  );
END;
$$;


ALTER FUNCTION "public"."get_campaign_analytics"("p_campaign_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_course_outline"("p_course_id" "uuid") RETURNS TABLE("id" "uuid", "module_id" "uuid", "title" "text", "position" integer, "content_type" "text", "has_video" boolean, "is_free_preview" boolean)
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
  SELECT l.id, l.module_id, l.title, l.position, l.content_type::text,
         (l.video_url IS NOT NULL AND l.video_url <> '') AS has_video,
         l.is_free_preview
  FROM public.lessons l
  JOIN public.modules m ON m.id = l.module_id
  JOIN public.courses c ON c.id = m.course_id
  WHERE m.course_id = p_course_id
    AND c.is_published = true
  ORDER BY m.position, l.position;
$$;


ALTER FUNCTION "public"."get_course_outline"("p_course_id" "uuid") OWNER TO "postgres";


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
  JOIN enrollments e ON e.course_id = c.id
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


ALTER FUNCTION "public"."get_drip_reminder_fixed"() OWNER TO "postgres";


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


ALTER FUNCTION "public"."get_drip_reminder_relative"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_event_reminders"() RETURNS TABLE("user_id" "uuid", "event_id" "uuid", "event_date" "date", "reminder_type" "text", "event_title" "text", "event_start_time" timestamp with time zone, "location_name" "text", "location_url" "text", "location_type" "text", "duration_minutes" integer, "email" "text", "discord_user_id" "text")
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
  WITH event_starts AS (
    -- Combine event_date (date) with the clock time from start_time (Stockholm time)
    SELECT
      s.user_id,
      s.event_id,
      s.event_date,
      e.title        AS event_title,
      e.location_name,
      e.location_url,
      e.location_type,
      e.duration_minutes,
      (s.event_date + (e.start_time AT TIME ZONE 'Europe/Stockholm')::time)
        AT TIME ZONE 'Europe/Stockholm' AS event_start_time
    FROM public.event_signups s
    JOIN public.events e ON e.id = s.event_id
    WHERE
      s.payment_status = 'paid'
      AND e.is_published = true
  ),
  candidates AS (
    SELECT
      es.*,
      p.email,
      p.discord_user_id,
      CASE
        WHEN es.event_start_time BETWEEN now() + INTERVAL '23 hours'
                                     AND now() + INTERVAL '25 hours'  THEN '24h'
        WHEN es.event_start_time BETWEEN now() + INTERVAL '50 minutes'
                                     AND now() + INTERVAL '70 minutes' THEN '1h'
        ELSE NULL
      END AS reminder_type
    FROM event_starts es
    JOIN public.profiles p ON p.id = es.user_id
    WHERE p.email IS NOT NULL
  )
  SELECT
    c.user_id,
    c.event_id,
    c.event_date,
    c.reminder_type,
    c.event_title,
    c.event_start_time,
    c.location_name,
    c.location_url,
    c.location_type,
    c.duration_minutes,
    c.email,
    c.discord_user_id
  FROM candidates c
  -- Exclude reminders already sent
  LEFT JOIN public.event_reminder_sent ers
    ON  ers.user_id       = c.user_id
    AND ers.event_id      = c.event_id
    AND ers.event_date    = c.event_date
    AND ers.reminder_type = c.reminder_type
  WHERE
    c.reminder_type IS NOT NULL
    AND ers.user_id IS NULL
$$;


ALTER FUNCTION "public"."get_event_reminders"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_event_signup_count"("p_event_id" "uuid", "p_event_date" "date") RETURNS integer
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
  SELECT COUNT(*)::INT FROM public.event_signups
  WHERE event_id = p_event_id AND event_date = p_event_date AND payment_status = 'paid';
$$;


ALTER FUNCTION "public"."get_event_signup_count"("p_event_id" "uuid", "p_event_date" "date") OWNER TO "postgres";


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


ALTER FUNCTION "public"."get_inactivity_reminders"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_public_campaign"("p_slug" "text") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE
  v_campaign  jsonb;
  v_items     jsonb;
  v_coupon    jsonb;
BEGIN
  -- Check: status='active' + not expired. starts_at is NOT checked
  -- (admin sets the status manually; datetime-local has no time zone)
  SELECT to_jsonb(c) - 'coupon_id'
  INTO v_campaign
  FROM public.campaigns c
  WHERE c.slug    = p_slug
    AND c.status  = 'active'
    AND c.ends_at >= now();

  IF v_campaign IS NULL THEN
    RETURN NULL;
  END IF;

  SELECT COALESCE(jsonb_agg(item_data ORDER BY (item_data->>'sort_order')::int), '[]'::jsonb)
  INTO v_items
  FROM (
    SELECT jsonb_build_object(
      'id',              ci.id,
      'item_type',       ci.item_type,
      'item_id',         ci.item_id,
      'sort_order',      ci.sort_order,
      'custom_label',    ci.custom_label,
      'custom_label_en', ci.custom_label_en,
      'title',           CASE ci.item_type
                           WHEN 'course'    THEN co.title
                           WHEN 'service'   THEN sv.title
                           WHEN 'event'     THEN ev.title
                           WHEN 'blog_post' THEN bp.title
                         END,
      'title_en',        CASE ci.item_type
                           WHEN 'service'   THEN sv.title_en
                           WHEN 'event'     THEN ev.title_en
                           WHEN 'blog_post' THEN bp.title_en
                           ELSE NULL
                         END,
      'slug',            CASE ci.item_type
                           WHEN 'course'    THEN co.slug
                           WHEN 'service'   THEN sv.slug
                           WHEN 'blog_post' THEN bp.slug
                           ELSE NULL
                         END,
      'cover_image_url', CASE ci.item_type
                           WHEN 'course'    THEN co.cover_image_url
                           WHEN 'service'   THEN sv.cover_image_url
                           WHEN 'event'     THEN ev.cover_image_url
                           WHEN 'blog_post' THEN bp.cover_image_url
                         END,
      'price_cents',     CASE ci.item_type
                           WHEN 'course'    THEN co.price_cents
                           WHEN 'service'   THEN sv.price_cents
                           ELSE NULL
                         END,
      -- Event-specific fields
      'start_time',    CASE WHEN ci.item_type = 'event' THEN to_jsonb(ev.start_time)    ELSE 'null'::jsonb END,
      'location_name', CASE WHEN ci.item_type = 'event' THEN to_jsonb(ev.location_name) ELSE 'null'::jsonb END,
      'location_type', CASE WHEN ci.item_type = 'event' THEN to_jsonb(ev.location_type) ELSE 'null'::jsonb END,
      'event_type',    CASE WHEN ci.item_type = 'event' THEN to_jsonb(ev.event_type)    ELSE 'null'::jsonb END,
      'price_type',    CASE WHEN ci.item_type = 'event' THEN to_jsonb(ev.price_type)    ELSE 'null'::jsonb END,
      'location_url',  CASE WHEN ci.item_type = 'event' THEN to_jsonb(ev.location_url)  ELSE 'null'::jsonb END
    ) AS item_data
    FROM public.campaign_items ci
    LEFT JOIN public.courses    co ON co.id = ci.item_id AND ci.item_type = 'course'
    LEFT JOIN public.services   sv ON sv.id = ci.item_id AND ci.item_type = 'service'
    LEFT JOIN public.events     ev ON ev.id = ci.item_id AND ci.item_type = 'event'
    LEFT JOIN public.blog_posts bp ON bp.id = ci.item_id AND ci.item_type = 'blog_post'
    WHERE ci.campaign_id = (v_campaign->>'id')::uuid
  ) sub;

  IF (v_campaign->>'coupon_id') IS NOT NULL THEN
    SELECT jsonb_build_object(
      'id',             cp.id,
      'code',           cp.code,
      'discount_type',  cp.discount_type,
      'discount_value', cp.discount_value
    )
    INTO v_coupon
    FROM public.coupons cp
    WHERE cp.id = (v_campaign->>'coupon_id')::uuid;
  END IF;

  RETURN v_campaign
    || jsonb_build_object('items', v_items)
    || jsonb_build_object('coupon', COALESCE(v_coupon, 'null'::jsonb));
END;
$$;


ALTER FUNCTION "public"."get_public_campaign"("p_slug" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_reflections_for_lesson"("p_lesson_id" "uuid", "p_user_id" "uuid") RETURNS TABLE("id" "uuid", "user_id" "uuid", "created_at" timestamp with time zone, "visibility" "text", "response_text" "text", "masked" boolean)
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE
  v_is_admin boolean;
BEGIN
  -- Check whether the caller is admin
  SELECT is_admin INTO v_is_admin FROM profiles WHERE profiles.id = p_user_id;
  v_is_admin := COALESCE(v_is_admin, false);

  IF v_is_admin THEN
    -- Admin: return admin+public in plain text, private masked
    RETURN QUERY
      SELECT r.id, r.user_id, r.created_at, r.visibility, r.response_text, false::boolean AS masked
      FROM reflections r
      WHERE r.lesson_id = p_lesson_id
        AND r.user_id != p_user_id
        AND r.visibility IN ('admin', 'public')
      UNION ALL
      SELECT r.id, r.user_id, r.created_at, r.visibility, ''::text AS response_text, true::boolean AS masked
      FROM reflections r
      WHERE r.lesson_id = p_lesson_id
        AND r.user_id != p_user_id
        AND r.visibility = 'private';
  ELSE
    -- Regular user: only public
    RETURN QUERY
      SELECT r.id, r.user_id, r.created_at, r.visibility, r.response_text, false::boolean AS masked
      FROM reflections r
      WHERE r.lesson_id = p_lesson_id
        AND r.user_id != p_user_id
        AND r.visibility = 'public';
  END IF;
END;
$$;


ALTER FUNCTION "public"."get_reflections_for_lesson"("p_lesson_id" "uuid", "p_user_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."handle_new_user"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
begin
  insert into public.profiles (id, email, name)
  values (new.id, new.email, new.raw_user_meta_data->>'name');
  return new;
end;
$$;


ALTER FUNCTION "public"."handle_new_user"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."is_admin"() RETURNS boolean
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
  SELECT COALESCE(
    (SELECT is_admin FROM public.profiles WHERE id = auth.uid()),
    false
  );
$$;


ALTER FUNCTION "public"."is_admin"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."prevent_self_admin_escalation"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
BEGIN
  IF (NEW.is_admin IS DISTINCT FROM OLD.is_admin
      OR NEW.role IS DISTINCT FROM OLD.role)
     AND auth.uid() IS NOT NULL          -- a signed-in end user (not service role)
     AND NOT public.is_admin() THEN      -- who is not an admin themselves
    RAISE EXCEPTION 'Otillåtet: is_admin/role kan inte ändras av användaren.';
  END IF;
  RETURN NEW;
END;
$$;


ALTER FUNCTION "public"."prevent_self_admin_escalation"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."process_campaign_lifecycle"() RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE
  v_campaign  public.campaigns%ROWTYPE;
BEGIN
  -- Activate scheduled campaigns
  FOR v_campaign IN
    SELECT * FROM public.campaigns
    WHERE status = 'scheduled'
      AND starts_at <= now()
      AND auto_activate = true
  LOOP
    UPDATE public.campaigns SET status = 'active' WHERE id = v_campaign.id;

    -- Activate linked coupon
    IF v_campaign.coupon_id IS NOT NULL THEN
      UPDATE public.coupons SET is_active = true WHERE id = v_campaign.coupon_id;
    END IF;

    -- Publish linked blog posts
    UPDATE public.blog_posts SET is_published = true, published_at = now()
    WHERE id IN (
      SELECT item_id FROM public.campaign_items
      WHERE campaign_id = v_campaign.id AND item_type = 'blog_post'
    ) AND NOT is_published;

    -- Flag linked services
    UPDATE public.services SET show_on_homepage = true
    WHERE id IN (
      SELECT item_id FROM public.campaign_items
      WHERE campaign_id = v_campaign.id AND item_type = 'service'
    );

    INSERT INTO public.campaign_actions_log (campaign_id, action_type, detail)
    VALUES (v_campaign.id, 'activated', jsonb_build_object('at', now()));
  END LOOP;

  -- End active campaigns whose end time has passed
  FOR v_campaign IN
    SELECT * FROM public.campaigns
    WHERE status = 'active' AND ends_at <= now()
  LOOP
    UPDATE public.campaigns SET status = 'ended' WHERE id = v_campaign.id;

    -- Deactivate coupon
    IF v_campaign.coupon_id IS NOT NULL THEN
      UPDATE public.coupons SET is_active = false WHERE id = v_campaign.coupon_id;
    END IF;

    -- Remove show_on_homepage for the campaign's services
    UPDATE public.services SET show_on_homepage = false
    WHERE id IN (
      SELECT item_id FROM public.campaign_items
      WHERE campaign_id = v_campaign.id AND item_type = 'service'
    );

    INSERT INTO public.campaign_actions_log (campaign_id, action_type, detail)
    VALUES (v_campaign.id, 'ended', jsonb_build_object('at', now()));
  END LOOP;
END;
$$;


ALTER FUNCTION "public"."process_campaign_lifecycle"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."process_scheduled_blog_posts"() RETURNS "void"
    LANGUAGE "sql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
  -- Publish posts whose scheduled time has passed
  UPDATE public.blog_posts
  SET
    is_published          = true,
    published_at          = now(),
    scheduled_publish_at  = null
  WHERE
    scheduled_publish_at IS NOT NULL
    AND scheduled_publish_at <= now()
    AND NOT is_published;

  -- Unpublish posts whose expiry time has passed
  UPDATE public.blog_posts
  SET
    is_published            = false,
    scheduled_unpublish_at  = null
  WHERE
    scheduled_unpublish_at IS NOT NULL
    AND scheduled_unpublish_at <= now()
    AND is_published;
$$;


ALTER FUNCTION "public"."process_scheduled_blog_posts"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."reset_coupon_uses"("p_id" "uuid") RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = auth.uid() AND is_admin = true) THEN
    RAISE EXCEPTION 'Åtkomst nekad';
  END IF;

  UPDATE public.coupons
  SET uses_count = 0
  WHERE id = p_id;
END;
$$;


ALTER FUNCTION "public"."reset_coupon_uses"("p_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."set_updated_at"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;


ALTER FUNCTION "public"."set_updated_at"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."sync_campaign_emails"("p_campaign_id" "uuid", "p_emails" "jsonb") RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = auth.uid() AND is_admin = true) THEN
    RAISE EXCEPTION 'Åtkomst nekad';
  END IF;

  -- Only remove pending emails (sent ones must be kept)
  DELETE FROM public.campaign_emails
  WHERE campaign_id = p_campaign_id AND status = 'pending';

  INSERT INTO public.campaign_emails (campaign_id, subject, subject_en, html_body, html_body_en, send_at, recipient_type)
  SELECT
    p_campaign_id,
    (el->>'subject')::text,
    el->>'subject_en',
    COALESCE(el->>'html_body', ''),
    el->>'html_body_en',
    (el->>'send_at')::timestamptz,
    COALESCE(el->>'recipient_type', 'all')::text
  FROM jsonb_array_elements(p_emails) AS el;
END;
$$;


ALTER FUNCTION "public"."sync_campaign_emails"("p_campaign_id" "uuid", "p_emails" "jsonb") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."sync_campaign_items"("p_campaign_id" "uuid", "p_items" "jsonb") RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = auth.uid() AND is_admin = true) THEN
    RAISE EXCEPTION 'Åtkomst nekad';
  END IF;

  DELETE FROM public.campaign_items WHERE campaign_id = p_campaign_id;

  INSERT INTO public.campaign_items (campaign_id, item_type, item_id, sort_order, custom_label, custom_label_en)
  SELECT
    p_campaign_id,
    (el->>'item_type')::text,
    (el->>'item_id')::uuid,
    COALESCE((el->>'sort_order')::integer, 0),
    el->>'custom_label',
    el->>'custom_label_en'
  FROM jsonb_array_elements(p_items) AS el;
END;
$$;


ALTER FUNCTION "public"."sync_campaign_items"("p_campaign_id" "uuid", "p_items" "jsonb") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."sync_discord_channel_watch"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
BEGIN
  -- New URL set (or changed)
  IF NEW.discord_url IS NOT NULL AND NEW.discord_url <> '' THEN
    INSERT INTO discord_channel_watch (channel_url, post_title, post_slug)
    VALUES (NEW.discord_url, NEW.title, NEW.slug)
    ON CONFLICT (channel_url) DO UPDATE
      SET post_title = EXCLUDED.post_title,
          post_slug  = EXCLUDED.post_slug;
  END IF;

  -- URL removed — delete from the watch table
  IF (TG_OP = 'UPDATE') AND (OLD.discord_url IS NOT NULL AND OLD.discord_url <> '')
     AND (NEW.discord_url IS NULL OR NEW.discord_url = '') THEN
    DELETE FROM discord_channel_watch WHERE channel_url = OLD.discord_url;
  END IF;

  RETURN NEW;
END;
$$;


ALTER FUNCTION "public"."sync_discord_channel_watch"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."update_payment_note"("p_payment_id" "uuid", "p_note" "text") RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = auth.uid() AND is_admin = true
  ) THEN
    RAISE EXCEPTION 'Åtkomst nekad';
  END IF;

  UPDATE public.payments
  SET admin_note = NULLIF(trim(p_note), '')
  WHERE id = p_payment_id;
END;
$$;


ALTER FUNCTION "public"."update_payment_note"("p_payment_id" "uuid", "p_note" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."upsert_campaign"("p_id" "uuid" DEFAULT NULL::"uuid", "p_name" "text" DEFAULT NULL::"text", "p_slug" "text" DEFAULT NULL::"text", "p_title" "text" DEFAULT NULL::"text", "p_title_en" "text" DEFAULT NULL::"text", "p_description" "text" DEFAULT NULL::"text", "p_description_en" "text" DEFAULT NULL::"text", "p_body" "text" DEFAULT NULL::"text", "p_body_en" "text" DEFAULT NULL::"text", "p_cover_image_url" "text" DEFAULT NULL::"text", "p_video_url" "text" DEFAULT NULL::"text", "p_coupon_id" "uuid" DEFAULT NULL::"uuid", "p_starts_at" timestamp with time zone DEFAULT NULL::timestamp with time zone, "p_ends_at" timestamp with time zone DEFAULT NULL::timestamp with time zone, "p_status" "text" DEFAULT 'draft'::"text", "p_auto_activate" boolean DEFAULT true, "p_freebie_type" "text" DEFAULT NULL::"text", "p_freebie_file_url" "text" DEFAULT NULL::"text", "p_freebie_course_id" "uuid" DEFAULT NULL::"uuid", "p_freebie_title" "text" DEFAULT NULL::"text", "p_freebie_title_en" "text" DEFAULT NULL::"text", "p_freebie_description" "text" DEFAULT NULL::"text", "p_freebie_description_en" "text" DEFAULT NULL::"text", "p_freebie_cover_image_url" "text" DEFAULT NULL::"text") RETURNS "uuid"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE
  v_id uuid;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;

  IF p_id IS NOT NULL THEN
    UPDATE public.campaigns SET
      name                    = COALESCE(p_name, name),
      slug                    = COALESCE(p_slug, slug),
      title                   = COALESCE(p_title, title),
      title_en                = p_title_en,
      description             = p_description,
      description_en          = p_description_en,
      body                    = p_body,
      body_en                 = p_body_en,
      cover_image_url         = p_cover_image_url,
      video_url               = p_video_url,
      coupon_id               = p_coupon_id,
      starts_at               = COALESCE(p_starts_at, starts_at),
      ends_at                 = COALESCE(p_ends_at, ends_at),
      status                  = COALESCE(p_status, status),
      auto_activate           = COALESCE(p_auto_activate, auto_activate),
      freebie_type            = p_freebie_type,
      freebie_file_url        = p_freebie_file_url,
      freebie_course_id       = p_freebie_course_id,
      freebie_title           = p_freebie_title,
      freebie_title_en        = p_freebie_title_en,
      freebie_description     = p_freebie_description,
      freebie_description_en  = p_freebie_description_en,
      freebie_cover_image_url = p_freebie_cover_image_url,
      updated_at              = now()
    WHERE id = p_id
    RETURNING id INTO v_id;
  ELSE
    INSERT INTO public.campaigns (
      name, slug, title, title_en, description, description_en,
      body, body_en, cover_image_url, video_url, coupon_id,
      starts_at, ends_at, status, auto_activate,
      freebie_type, freebie_file_url, freebie_course_id,
      freebie_title, freebie_title_en,
      freebie_description, freebie_description_en, freebie_cover_image_url
    ) VALUES (
      p_name, p_slug, p_title, p_title_en, p_description, p_description_en,
      p_body, p_body_en, p_cover_image_url, p_video_url, p_coupon_id,
      p_starts_at, p_ends_at, p_status, p_auto_activate,
      p_freebie_type, p_freebie_file_url, p_freebie_course_id,
      p_freebie_title, p_freebie_title_en,
      p_freebie_description, p_freebie_description_en, p_freebie_cover_image_url
    )
    RETURNING id INTO v_id;
  END IF;
  RETURN v_id;
END;
$$;


ALTER FUNCTION "public"."upsert_campaign"("p_id" "uuid", "p_name" "text", "p_slug" "text", "p_title" "text", "p_title_en" "text", "p_description" "text", "p_description_en" "text", "p_body" "text", "p_body_en" "text", "p_cover_image_url" "text", "p_video_url" "text", "p_coupon_id" "uuid", "p_starts_at" timestamp with time zone, "p_ends_at" timestamp with time zone, "p_status" "text", "p_auto_activate" boolean, "p_freebie_type" "text", "p_freebie_file_url" "text", "p_freebie_course_id" "uuid", "p_freebie_title" "text", "p_freebie_title_en" "text", "p_freebie_description" "text", "p_freebie_description_en" "text", "p_freebie_cover_image_url" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."upsert_coupon"("p_id" "uuid", "p_code" "text", "p_discount_type" "text", "p_discount_value" integer, "p_currency" "text", "p_max_uses" integer, "p_valid_from" timestamp with time zone, "p_valid_to" timestamp with time zone, "p_course_ids" "uuid"[], "p_purchase_types" "text"[], "p_min_amount_cents" integer, "p_campaign_name" "text", "p_is_active" boolean, "p_service_ids" "uuid"[] DEFAULT NULL::"uuid"[], "p_customer_type" "text" DEFAULT 'all'::"text") RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;

  IF p_id IS NULL THEN
    INSERT INTO public.coupons (
      code, discount_type, discount_value, currency,
      max_uses, valid_from, valid_to, course_ids, service_ids,
      purchase_types, min_amount_cents, campaign_name, is_active, customer_type
    ) VALUES (
      upper(p_code), p_discount_type, p_discount_value, p_currency,
      p_max_uses, p_valid_from, p_valid_to, p_course_ids, p_service_ids,
      p_purchase_types, p_min_amount_cents, p_campaign_name, p_is_active, p_customer_type
    );
  ELSE
    UPDATE public.coupons SET
      discount_type    = p_discount_type,
      discount_value   = p_discount_value,
      currency         = p_currency,
      max_uses         = p_max_uses,
      valid_from       = p_valid_from,
      valid_to         = p_valid_to,
      course_ids       = p_course_ids,
      service_ids      = p_service_ids,
      purchase_types   = p_purchase_types,
      min_amount_cents = p_min_amount_cents,
      campaign_name    = p_campaign_name,
      is_active        = p_is_active,
      customer_type    = p_customer_type
    WHERE id = p_id;
  END IF;
END;
$$;


ALTER FUNCTION "public"."upsert_coupon"("p_id" "uuid", "p_code" "text", "p_discount_type" "text", "p_discount_value" integer, "p_currency" "text", "p_max_uses" integer, "p_valid_from" timestamp with time zone, "p_valid_to" timestamp with time zone, "p_course_ids" "uuid"[], "p_purchase_types" "text"[], "p_min_amount_cents" integer, "p_campaign_name" "text", "p_is_active" boolean, "p_service_ids" "uuid"[], "p_customer_type" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."validate_coupon"("p_code" "text", "p_course_id" "uuid" DEFAULT NULL::"uuid", "p_purchase_type" "text" DEFAULT NULL::"text", "p_amount_cents" integer DEFAULT 0, "p_service_id" "uuid" DEFAULT NULL::"uuid", "p_customer_type" "text" DEFAULT 'private'::"text") RETURNS TABLE("valid" boolean, "discount_cents" integer, "final_price_cents" integer, "error_message" "text")
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE
  v_coupon   coupons%ROWTYPE;
  v_discount integer := 0;
BEGIN
  SELECT * INTO v_coupon
  FROM public.coupons
  WHERE upper(code) = upper(p_code);

  IF NOT FOUND THEN
    RETURN QUERY SELECT false, 0, p_amount_cents, 'Ogiltig kupongkod.'::text;
    RETURN;
  END IF;

  -- An inactive, not yet valid, expired or used-up code gives the same answer as
  -- an unknown code: the function is callable by anon, and different answers would reveal
  -- which codes exist (or have existed).
  IF NOT v_coupon.is_active
     OR v_coupon.valid_from > now()
     OR (v_coupon.valid_to IS NOT NULL AND v_coupon.valid_to < now())
     OR (v_coupon.max_uses IS NOT NULL AND v_coupon.uses_count >= v_coupon.max_uses) THEN
    RETURN QUERY SELECT false, 0, p_amount_cents, 'Ogiltig kupongkod.'::text;
    RETURN;
  END IF;

  -- Customer type filter
  IF v_coupon.customer_type <> 'all' AND v_coupon.customer_type <> p_customer_type THEN
    RETURN QUERY SELECT false, 0, p_amount_cents,
      CASE v_coupon.customer_type
        WHEN 'private' THEN 'Kupongkoden gäller endast för privatkunder.'
        WHEN 'company' THEN 'Kupongkoden gäller endast för företag/organisationer.'
      END::text;
    RETURN;
  END IF;

  IF p_course_id IS NOT NULL
     AND v_coupon.course_ids IS NOT NULL
     AND NOT (p_course_id = ANY(v_coupon.course_ids)) THEN
    RETURN QUERY SELECT false, 0, p_amount_cents, 'Kupongkoden gäller inte för denna kurs.'::text;
    RETURN;
  END IF;

  IF p_service_id IS NOT NULL
     AND v_coupon.service_ids IS NOT NULL
     AND NOT (p_service_id = ANY(v_coupon.service_ids)) THEN
    RETURN QUERY SELECT false, 0, p_amount_cents, 'Kupongkoden gäller inte för denna tjänst.'::text;
    RETURN;
  END IF;

  IF p_purchase_type IS NOT NULL
     AND v_coupon.purchase_types IS NOT NULL
     AND NOT (p_purchase_type = ANY(v_coupon.purchase_types)) THEN
    RETURN QUERY SELECT false, 0, p_amount_cents, 'Kupongkoden gäller inte för detta köpalternativ.'::text;
    RETURN;
  END IF;

  IF v_coupon.min_amount_cents IS NOT NULL AND p_amount_cents < v_coupon.min_amount_cents THEN
    RETURN QUERY SELECT false, 0, p_amount_cents,
      format('Kupongkoden kräver ett minimiköp på %s kr.', v_coupon.min_amount_cents / 100)::text;
    RETURN;
  END IF;

  IF v_coupon.discount_type = 'percent' THEN
    v_discount := (p_amount_cents * v_coupon.discount_value / 100);
  ELSE
    v_discount := v_coupon.discount_value;
  END IF;

  v_discount := LEAST(v_discount, p_amount_cents);

  RETURN QUERY SELECT true, v_discount, (p_amount_cents - v_discount), null::text;
END;
$$;


ALTER FUNCTION "public"."validate_coupon"("p_code" "text", "p_course_id" "uuid", "p_purchase_type" "text", "p_amount_cents" integer, "p_service_id" "uuid", "p_customer_type" "text") OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."admin_settings" (
    "key" "text" NOT NULL,
    "value" "text" NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"()
);


ALTER TABLE "public"."admin_settings" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."blog_post_tags" (
    "post_id" "uuid" NOT NULL,
    "tag_id" "uuid" NOT NULL
);


ALTER TABLE "public"."blog_post_tags" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."blog_posts" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "title" "text" NOT NULL,
    "slug" "text" NOT NULL,
    "excerpt" "text",
    "body" "text" NOT NULL,
    "cover_image_url" "text",
    "is_published" boolean DEFAULT false,
    "published_at" timestamp with time zone,
    "author_id" "uuid",
    "created_at" timestamp with time zone DEFAULT "now"(),
    "updated_at" timestamp with time zone DEFAULT "now"(),
    "show_on_homepage" boolean DEFAULT false NOT NULL,
    "video_url" "text",
    "lang" "text" DEFAULT 'sv'::"text" NOT NULL,
    "discord_url" "text",
    "cover_focal_point" "text" DEFAULT 'center'::"text" NOT NULL,
    "scheduled_publish_at" timestamp with time zone,
    "scheduled_unpublish_at" timestamp with time zone,
    CONSTRAINT "blog_posts_cover_focal_point_check" CHECK (("cover_focal_point" = ANY (ARRAY['top'::"text", 'center'::"text", 'bottom'::"text"]))),
    CONSTRAINT "blog_posts_lang_check" CHECK (("lang" = ANY (ARRAY['sv'::"text", 'en'::"text"])))
);


ALTER TABLE "public"."blog_posts" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."blog_tags" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "name" "text" NOT NULL,
    "slug" "text" NOT NULL,
    "sort_order" integer DEFAULT 0,
    "name_en" "text"
);


ALTER TABLE "public"."blog_tags" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."campaign_actions_log" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "campaign_id" "uuid" NOT NULL,
    "action_type" "text" NOT NULL,
    "detail" "jsonb",
    "executed_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."campaign_actions_log" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."campaign_emails" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "campaign_id" "uuid" NOT NULL,
    "subject" "text" NOT NULL,
    "subject_en" "text",
    "html_body" "text" DEFAULT ''::"text" NOT NULL,
    "html_body_en" "text",
    "send_at" timestamp with time zone NOT NULL,
    "status" "text" DEFAULT 'pending'::"text" NOT NULL,
    "recipient_type" "text" DEFAULT 'all'::"text" NOT NULL,
    "sent_email_id" "uuid",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "campaign_emails_recipient_type_check" CHECK (("recipient_type" = ANY (ARRAY['all'::"text", 'course_students'::"text", 'service_buyers'::"text", 'newsletter'::"text", 'campaign_leads'::"text"]))),
    CONSTRAINT "campaign_emails_status_check" CHECK (("status" = ANY (ARRAY['pending'::"text", 'sending'::"text", 'sent'::"text", 'failed'::"text", 'cancelled'::"text"])))
);


ALTER TABLE "public"."campaign_emails" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."campaign_items" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "campaign_id" "uuid" NOT NULL,
    "item_type" "text" NOT NULL,
    "item_id" "uuid" NOT NULL,
    "sort_order" integer DEFAULT 0 NOT NULL,
    "custom_label" "text",
    "custom_label_en" "text",
    CONSTRAINT "campaign_items_item_type_check" CHECK (("item_type" = ANY (ARRAY['course'::"text", 'service'::"text", 'event'::"text", 'blog_post'::"text"])))
);


ALTER TABLE "public"."campaign_items" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."campaign_leads" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "campaign_id" "uuid" NOT NULL,
    "email" "text" NOT NULL,
    "name" "text",
    "user_id" "uuid",
    "freebie_delivered" boolean DEFAULT false NOT NULL,
    "subscribed_to_newsletter" boolean DEFAULT true NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "unsubscribe_token" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "campaign_unsubscribed_at" timestamp with time zone
);


ALTER TABLE "public"."campaign_leads" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."campaigns" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "name" "text" NOT NULL,
    "slug" "text" NOT NULL,
    "title" "text" NOT NULL,
    "title_en" "text",
    "description" "text",
    "description_en" "text",
    "body" "text",
    "body_en" "text",
    "cover_image_url" "text",
    "coupon_id" "uuid",
    "starts_at" timestamp with time zone NOT NULL,
    "ends_at" timestamp with time zone NOT NULL,
    "status" "text" DEFAULT 'draft'::"text" NOT NULL,
    "auto_activate" boolean DEFAULT true NOT NULL,
    "freebie_type" "text",
    "freebie_file_url" "text",
    "freebie_course_id" "uuid",
    "freebie_title" "text",
    "freebie_title_en" "text",
    "freebie_description" "text",
    "freebie_description_en" "text",
    "freebie_cover_image_url" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "video_url" "text",
    CONSTRAINT "campaigns_freebie_type_check" CHECK (("freebie_type" = ANY (ARRAY['pdf'::"text", 'course'::"text"]))),
    CONSTRAINT "campaigns_status_check" CHECK (("status" = ANY (ARRAY['draft'::"text", 'scheduled'::"text", 'active'::"text", 'ended'::"text", 'cancelled'::"text"])))
);


ALTER TABLE "public"."campaigns" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."cohorts" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "course_id" "uuid" NOT NULL,
    "name" "text" NOT NULL,
    "start_date" "date" NOT NULL,
    "end_date" "date",
    "drip_base" "text" DEFAULT 'cohort_start'::"text" NOT NULL,
    "max_participants" integer,
    "enrollment_open" boolean DEFAULT true NOT NULL,
    "is_default" boolean DEFAULT false NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."cohorts" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."consents" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "user_id" "uuid",
    "type" "text" NOT NULL,
    "accepted" boolean NOT NULL,
    "consent_text" "text" NOT NULL,
    "consent_version" "text" DEFAULT 'v1.0'::"text" NOT NULL,
    "ip_address" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."consents" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."coupons" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "code" "text" NOT NULL,
    "discount_type" "text" NOT NULL,
    "discount_value" integer NOT NULL,
    "currency" "text" DEFAULT 'SEK'::"text" NOT NULL,
    "max_uses" integer,
    "uses_count" integer DEFAULT 0 NOT NULL,
    "valid_from" timestamp with time zone DEFAULT "now"() NOT NULL,
    "valid_to" timestamp with time zone,
    "course_ids" "uuid"[],
    "purchase_types" "text"[],
    "min_amount_cents" integer,
    "campaign_name" "text",
    "is_active" boolean DEFAULT true NOT NULL,
    "stripe_coupon_id" "text",
    "stripe_promo_id" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "deleted_at" timestamp with time zone,
    "service_ids" "uuid"[],
    "customer_type" "text" DEFAULT 'all'::"text" NOT NULL,
    CONSTRAINT "coupons_customer_type_check" CHECK (("customer_type" = ANY (ARRAY['all'::"text", 'private'::"text", 'company'::"text"]))),
    CONSTRAINT "coupons_discount_type_check" CHECK (("discount_type" = ANY (ARRAY['percent'::"text", 'fixed_amount'::"text"]))),
    CONSTRAINT "coupons_discount_value_check" CHECK (("discount_value" > 0))
);


ALTER TABLE "public"."coupons" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."course_resources" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "course_id" "uuid" NOT NULL,
    "title" "text" NOT NULL,
    "url" "text" NOT NULL,
    "resource_type" "text" DEFAULT 'link'::"text" NOT NULL,
    "position" integer DEFAULT 0 NOT NULL
);


ALTER TABLE "public"."course_resources" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."courses" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "title" "text" NOT NULL,
    "slug" "text" NOT NULL,
    "description" "text",
    "cover_image_url" "text",
    "is_free" boolean DEFAULT true NOT NULL,
    "price_cents" integer DEFAULT 0 NOT NULL,
    "currency" "text" DEFAULT 'SEK'::"text" NOT NULL,
    "is_published" boolean DEFAULT false NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "language" "text" DEFAULT 'sv'::"text" NOT NULL,
    "trailer_url" "text",
    "course_goal_enabled" boolean DEFAULT false NOT NULL,
    "coaching_price_cents" integer DEFAULT 0 NOT NULL,
    "coaching_cal_url" "text" DEFAULT ''::"text" NOT NULL,
    "discord_category_id" "text",
    "discord_structure_created_at" timestamp with time zone,
    CONSTRAINT "courses_language_check" CHECK (("language" = ANY (ARRAY['sv'::"text", 'en'::"text"])))
);


ALTER TABLE "public"."courses" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."discord_channel_watch" (
    "channel_url" "text" NOT NULL,
    "post_title" "text",
    "post_slug" "text",
    "last_count" integer DEFAULT 0 NOT NULL,
    "last_checked" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."discord_channel_watch" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."discord_user_roles" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "user_id" "uuid" NOT NULL,
    "course_id" "uuid" NOT NULL,
    "module_id" "uuid" NOT NULL,
    "discord_role_id" "text" NOT NULL,
    "assigned_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "removed_at" timestamp with time zone
);


ALTER TABLE "public"."discord_user_roles" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."drip_reminder_sent" (
    "user_id" "uuid" NOT NULL,
    "module_id" "uuid" NOT NULL,
    "sent_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."drip_reminder_sent" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."email_preferences" (
    "user_id" "uuid" NOT NULL,
    "category" "text" NOT NULL,
    "opted_in" boolean DEFAULT true NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "discord_opted_in" boolean DEFAULT true NOT NULL
);


ALTER TABLE "public"."email_preferences" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."enrollments" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "user_id" "uuid" NOT NULL,
    "course_id" "uuid" NOT NULL,
    "enrolled_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "cohort_id" "uuid" NOT NULL,
    "payment_status" "text" DEFAULT 'free'::"text" NOT NULL,
    "stripe_session_id" "text",
    "stripe_payment_intent_id" "text",
    "amount_paid_cents" integer DEFAULT 0 NOT NULL,
    "currency_paid" "text" DEFAULT 'SEK'::"text" NOT NULL,
    "purchase_type" "text" DEFAULT 'course'::"text" NOT NULL,
    "paid_at" timestamp with time zone,
    CONSTRAINT "enrollments_payment_status_check" CHECK (("payment_status" = ANY (ARRAY['free'::"text", 'pending'::"text", 'paid'::"text", 'failed'::"text", 'refunded'::"text"]))),
    CONSTRAINT "enrollments_purchase_type_check" CHECK (("purchase_type" = ANY (ARRAY['course'::"text", 'bundle'::"text"])))
);


ALTER TABLE "public"."enrollments" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."event_exceptions" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "event_id" "uuid" NOT NULL,
    "exception_date" "date" NOT NULL,
    "reason" "text"
);


ALTER TABLE "public"."event_exceptions" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."event_reminder_sent" (
    "user_id" "uuid" NOT NULL,
    "event_id" "uuid" NOT NULL,
    "event_date" "date" NOT NULL,
    "reminder_type" "text" NOT NULL,
    "sent_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "event_reminder_sent_reminder_type_check" CHECK (("reminder_type" = ANY (ARRAY['24h'::"text", '1h'::"text"])))
);


ALTER TABLE "public"."event_reminder_sent" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."event_signups" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "event_id" "uuid" NOT NULL,
    "event_date" "date" NOT NULL,
    "user_id" "uuid" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "payment_status" "text" DEFAULT 'paid'::"text" NOT NULL,
    "stripe_session_id" "text",
    "amount_paid_cents" integer DEFAULT 0 NOT NULL,
    CONSTRAINT "event_signups_payment_status_check" CHECK (("payment_status" = ANY (ARRAY['pending'::"text", 'paid'::"text", 'refunded'::"text"])))
);


ALTER TABLE "public"."event_signups" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."goals" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "user_id" "uuid" NOT NULL,
    "course_id" "uuid" NOT NULL,
    "module_id" "uuid",
    "goal_text" "text" NOT NULL,
    "reflection_text" "text",
    "status" "text" DEFAULT 'active'::"text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "reflected_at" timestamp with time zone,
    CONSTRAINT "goals_status_check" CHECK (("status" = ANY (ARRAY['active'::"text", 'achieved'::"text"])))
);


ALTER TABLE "public"."goals" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."inactivity_reminder_sent" (
    "user_id" "uuid" NOT NULL,
    "course_id" "uuid" NOT NULL,
    "sent_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."inactivity_reminder_sent" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."lesson_progress" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "user_id" "uuid" NOT NULL,
    "lesson_id" "uuid" NOT NULL,
    "completed_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."lesson_progress" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."lessons" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "module_id" "uuid" NOT NULL,
    "title" "text" NOT NULL,
    "content_html" "text",
    "video_url" "text",
    "position" integer DEFAULT 0 NOT NULL,
    "is_free_preview" boolean DEFAULT false NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "content" "text",
    "content_type" "text" DEFAULT 'text'::"text",
    "slug" "text",
    "coaching_booking_url" "text",
    "webinar_starts_at" timestamp with time zone,
    "webinar_live_url" "text",
    "webinar_recorded_url" "text",
    "reflection_enabled" boolean DEFAULT false NOT NULL,
    "reflection_question" "text",
    "attachments" "jsonb" DEFAULT '[]'::"jsonb",
    "discord_thread_id" "text",
    "discord_thread_enabled" boolean DEFAULT false NOT NULL
);


ALTER TABLE "public"."lessons" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."modules" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "course_id" "uuid" NOT NULL,
    "title" "text" NOT NULL,
    "position" integer DEFAULT 0 NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "available_after_days" integer,
    "available_from" timestamp with time zone,
    "send_reminder_email" boolean DEFAULT false NOT NULL,
    "goals_enabled" boolean DEFAULT false NOT NULL,
    "discord_forum_channel_id" "text",
    "discord_role_id" "text",
    "discord_role_name" "text"
);


ALTER TABLE "public"."modules" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."payments" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "user_id" "uuid" NOT NULL,
    "course_id" "uuid",
    "stripe_session_id" "text",
    "stripe_payment_intent_id" "text",
    "amount_cents" integer NOT NULL,
    "currency" "text" DEFAULT 'SEK'::"text" NOT NULL,
    "purchase_type" "text" DEFAULT 'course'::"text" NOT NULL,
    "status" "text" DEFAULT 'pending'::"text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "completed_at" timestamp with time zone,
    "user_email" "text",
    "admin_note" "text",
    "coupon_code" "text",
    "discount_cents" integer DEFAULT 0 NOT NULL,
    "original_amount_cents" integer,
    "service_id" "uuid",
    "customer_type" "text",
    CONSTRAINT "payments_customer_type_check" CHECK (("customer_type" = ANY (ARRAY['private'::"text", 'company'::"text"]))),
    CONSTRAINT "payments_purchase_type_check" CHECK (("purchase_type" = ANY (ARRAY['course'::"text", 'bundle'::"text", 'service'::"text"]))),
    CONSTRAINT "payments_status_check" CHECK (("status" = ANY (ARRAY['pending'::"text", 'completed'::"text", 'failed'::"text", 'refunded'::"text", 'paid'::"text"])))
);


ALTER TABLE "public"."payments" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."profiles" (
    "id" "uuid" NOT NULL,
    "email" "text" NOT NULL,
    "name" "text",
    "is_admin" boolean DEFAULT false NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "unsubscribe_token" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "preferred_language" "text" DEFAULT 'sv'::"text" NOT NULL,
    "preferred_currency" "text" DEFAULT 'SEK'::"text" NOT NULL,
    "show_vat" boolean DEFAULT true NOT NULL,
    "role" "text" DEFAULT 'participant'::"text",
    "discord_user_id" "text",
    CONSTRAINT "profiles_preferred_currency_check" CHECK (("preferred_currency" = ANY (ARRAY['SEK'::"text", 'EUR'::"text"]))),
    CONSTRAINT "profiles_preferred_language_check" CHECK (("preferred_language" = ANY (ARRAY['sv'::"text", 'en'::"text"])))
);


ALTER TABLE "public"."profiles" OWNER TO "postgres";


COMMENT ON COLUMN "public"."profiles"."preferred_currency" IS 'Föredragen visningsvaluta: SEK eller EUR (ungefärlig omräkning)';



COMMENT ON COLUMN "public"."profiles"."show_vat" IS 'Om true visas priser inkl. 25% moms; om false visas pris exkl. moms';



CREATE TABLE IF NOT EXISTS "public"."reflection_comments" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "reflection_id" "uuid" NOT NULL,
    "user_id" "uuid" NOT NULL,
    "content" "text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "reflection_comments_content_check" CHECK ((("char_length"("content") >= 1) AND ("char_length"("content") <= 1000)))
);


ALTER TABLE "public"."reflection_comments" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."reflection_reactions" (
    "reflection_id" "uuid" NOT NULL,
    "user_id" "uuid" NOT NULL,
    "type" "text" NOT NULL,
    CONSTRAINT "reflection_reactions_type_check" CHECK (("type" = ANY (ARRAY['👍'::"text", '❤️'::"text", '🙏'::"text"])))
);


ALTER TABLE "public"."reflection_reactions" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."reflections" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "lesson_id" "uuid" NOT NULL,
    "user_id" "uuid" NOT NULL,
    "response_text" "text" NOT NULL,
    "visibility" "text" DEFAULT 'admin'::"text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"(),
    "updated_at" timestamp with time zone DEFAULT "now"()
);


ALTER TABLE "public"."reflections" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."reviews" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "user_id" "uuid",
    "course_id" "uuid",
    "cohort_id" "uuid",
    "display_name" "text" NOT NULL,
    "display_title" "text",
    "rating" smallint,
    "review_text" "text" NOT NULL,
    "status" "public"."review_status" DEFAULT 'draft'::"public"."review_status" NOT NULL,
    "submitted_at" timestamp with time zone,
    "approved_at" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "service_id" "uuid",
    "source" "text" DEFAULT 'platform'::"text" NOT NULL,
    CONSTRAINT "reviews_rating_check" CHECK ((("rating" >= 1) AND ("rating" <= 5))),
    CONSTRAINT "reviews_requires_product" CHECK ((("course_id" IS NOT NULL) OR ("service_id" IS NOT NULL)))
);


ALTER TABLE "public"."reviews" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."sent_emails" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "subject" "text" NOT NULL,
    "html" "text" NOT NULL,
    "from_name" "text",
    "from_email" "text",
    "recipient_type" "text" DEFAULT 'all'::"text" NOT NULL,
    "course_id" "uuid",
    "recipient_count" integer DEFAULT 0 NOT NULL,
    "succeeded" integer DEFAULT 0 NOT NULL,
    "failed" integer DEFAULT 0 NOT NULL,
    "sent_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "email_type" "text" DEFAULT 'nyheter'::"text" NOT NULL
);


ALTER TABLE "public"."sent_emails" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."service_bookings" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "service_id" "uuid",
    "user_id" "uuid",
    "name" "text" NOT NULL,
    "email" "text" NOT NULL,
    "message" "text",
    "status" "text" DEFAULT 'pending'::"text",
    "booked_at" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT "now"(),
    CONSTRAINT "service_bookings_status_check" CHECK (("status" = ANY (ARRAY['pending'::"text", 'confirmed'::"text", 'completed'::"text", 'cancelled'::"text"])))
);


ALTER TABLE "public"."service_bookings" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."service_categories" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "name" "text" NOT NULL,
    "slug" "text" NOT NULL,
    "description" "text",
    "sort_order" integer DEFAULT 0,
    "created_at" timestamp with time zone DEFAULT "now"(),
    "name_en" "text"
);


ALTER TABLE "public"."service_categories" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."service_purchases" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "service_id" "uuid" NOT NULL,
    "user_id" "uuid" NOT NULL,
    "stripe_session_id" "text",
    "stripe_payment_intent_id" "text",
    "payment_status" "text" DEFAULT 'pending'::"text" NOT NULL,
    "amount_paid_cents" integer,
    "currency_paid" "text" DEFAULT 'SEK'::"text",
    "paid_at" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT "now"(),
    CONSTRAINT "service_purchases_payment_status_check" CHECK (("payment_status" = ANY (ARRAY['pending'::"text", 'paid'::"text", 'refunded'::"text"])))
);


ALTER TABLE "public"."service_purchases" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."services" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "title" "text" NOT NULL,
    "slug" "text" NOT NULL,
    "description" "text",
    "body" "text",
    "service_type" "public"."service_type" DEFAULT 'coaching'::"public"."service_type",
    "price_cents" integer,
    "currency" "text" DEFAULT 'SEK'::"text",
    "duration_minutes" integer,
    "max_participants" integer,
    "is_published" boolean DEFAULT false,
    "cover_image_url" "text",
    "booking_url" "text",
    "sort_order" integer DEFAULT 0,
    "created_at" timestamp with time zone DEFAULT "now"(),
    "updated_at" timestamp with time zone DEFAULT "now"(),
    "category_id" "uuid",
    "show_on_homepage" boolean DEFAULT false,
    "video_embed_url" "text",
    "title_en" "text",
    "description_en" "text",
    "body_en" "text",
    "price_company_cents" integer,
    "cal_link_company" "text",
    "allow_multiple_purchases" boolean DEFAULT false NOT NULL
);


ALTER TABLE "public"."services" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."site_content" (
    "page" "text" NOT NULL,
    "lang" "text" NOT NULL,
    "key" "text" NOT NULL,
    "value" "text" NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."site_content" OWNER TO "postgres";


ALTER TABLE ONLY "public"."admin_settings"
    ADD CONSTRAINT "admin_settings_pkey" PRIMARY KEY ("key");



ALTER TABLE ONLY "public"."blog_tags"
    ADD CONSTRAINT "blog_categories_name_key" UNIQUE ("name");



ALTER TABLE ONLY "public"."blog_tags"
    ADD CONSTRAINT "blog_categories_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."blog_tags"
    ADD CONSTRAINT "blog_categories_slug_key" UNIQUE ("slug");



ALTER TABLE ONLY "public"."blog_post_tags"
    ADD CONSTRAINT "blog_post_tags_pkey" PRIMARY KEY ("post_id", "tag_id");



ALTER TABLE ONLY "public"."blog_posts"
    ADD CONSTRAINT "blog_posts_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."blog_posts"
    ADD CONSTRAINT "blog_posts_slug_key" UNIQUE ("slug");



ALTER TABLE ONLY "public"."campaign_actions_log"
    ADD CONSTRAINT "campaign_actions_log_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."campaign_emails"
    ADD CONSTRAINT "campaign_emails_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."campaign_items"
    ADD CONSTRAINT "campaign_items_campaign_id_item_type_item_id_key" UNIQUE ("campaign_id", "item_type", "item_id");



ALTER TABLE ONLY "public"."campaign_items"
    ADD CONSTRAINT "campaign_items_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."campaign_leads"
    ADD CONSTRAINT "campaign_leads_campaign_id_email_key" UNIQUE ("campaign_id", "email");



ALTER TABLE ONLY "public"."campaign_leads"
    ADD CONSTRAINT "campaign_leads_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."campaigns"
    ADD CONSTRAINT "campaigns_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."campaigns"
    ADD CONSTRAINT "campaigns_slug_key" UNIQUE ("slug");



ALTER TABLE ONLY "public"."cohorts"
    ADD CONSTRAINT "cohorts_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."consents"
    ADD CONSTRAINT "consents_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."coupons"
    ADD CONSTRAINT "coupons_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."course_resources"
    ADD CONSTRAINT "course_resources_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."courses"
    ADD CONSTRAINT "courses_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."courses"
    ADD CONSTRAINT "courses_slug_key" UNIQUE ("slug");



ALTER TABLE ONLY "public"."discord_channel_watch"
    ADD CONSTRAINT "discord_channel_watch_pkey" PRIMARY KEY ("channel_url");



ALTER TABLE ONLY "public"."discord_user_roles"
    ADD CONSTRAINT "discord_user_roles_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."discord_user_roles"
    ADD CONSTRAINT "discord_user_roles_user_id_course_id_key" UNIQUE ("user_id", "course_id");



ALTER TABLE ONLY "public"."drip_reminder_sent"
    ADD CONSTRAINT "drip_reminder_sent_pkey" PRIMARY KEY ("user_id", "module_id");



ALTER TABLE ONLY "public"."email_preferences"
    ADD CONSTRAINT "email_preferences_pkey" PRIMARY KEY ("user_id", "category");



ALTER TABLE ONLY "public"."enrollments"
    ADD CONSTRAINT "enrollments_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."enrollments"
    ADD CONSTRAINT "enrollments_user_cohort_unique" UNIQUE ("user_id", "cohort_id");



ALTER TABLE ONLY "public"."enrollments"
    ADD CONSTRAINT "enrollments_user_id_course_id_key" UNIQUE ("user_id", "course_id");



ALTER TABLE ONLY "public"."event_exceptions"
    ADD CONSTRAINT "event_exceptions_event_id_exception_date_key" UNIQUE ("event_id", "exception_date");



ALTER TABLE ONLY "public"."event_exceptions"
    ADD CONSTRAINT "event_exceptions_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."event_reminder_sent"
    ADD CONSTRAINT "event_reminder_sent_pkey" PRIMARY KEY ("user_id", "event_id", "event_date", "reminder_type");



ALTER TABLE ONLY "public"."event_signups"
    ADD CONSTRAINT "event_signups_event_id_event_date_user_id_key" UNIQUE ("event_id", "event_date", "user_id");



ALTER TABLE ONLY "public"."event_signups"
    ADD CONSTRAINT "event_signups_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."events"
    ADD CONSTRAINT "events_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."goals"
    ADD CONSTRAINT "goals_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."inactivity_reminder_sent"
    ADD CONSTRAINT "inactivity_reminder_sent_pkey" PRIMARY KEY ("user_id", "course_id");



ALTER TABLE ONLY "public"."lesson_progress"
    ADD CONSTRAINT "lesson_progress_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."lesson_progress"
    ADD CONSTRAINT "lesson_progress_user_id_lesson_id_key" UNIQUE ("user_id", "lesson_id");



ALTER TABLE ONLY "public"."lessons"
    ADD CONSTRAINT "lessons_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."modules"
    ADD CONSTRAINT "modules_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."payments"
    ADD CONSTRAINT "payments_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."payments"
    ADD CONSTRAINT "payments_stripe_session_id_key" UNIQUE ("stripe_session_id");



ALTER TABLE ONLY "public"."profiles"
    ADD CONSTRAINT "profiles_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."reflection_comments"
    ADD CONSTRAINT "reflection_comments_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."reflection_reactions"
    ADD CONSTRAINT "reflection_reactions_pkey" PRIMARY KEY ("reflection_id", "user_id", "type");



ALTER TABLE ONLY "public"."reflections"
    ADD CONSTRAINT "reflections_lesson_id_user_id_key" UNIQUE ("lesson_id", "user_id");



ALTER TABLE ONLY "public"."reflections"
    ADD CONSTRAINT "reflections_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."reviews"
    ADD CONSTRAINT "reviews_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."sent_emails"
    ADD CONSTRAINT "sent_emails_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."service_bookings"
    ADD CONSTRAINT "service_bookings_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."service_categories"
    ADD CONSTRAINT "service_categories_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."service_categories"
    ADD CONSTRAINT "service_categories_slug_key" UNIQUE ("slug");



ALTER TABLE ONLY "public"."service_purchases"
    ADD CONSTRAINT "service_purchases_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."service_purchases"
    ADD CONSTRAINT "service_purchases_stripe_session_id_key" UNIQUE ("stripe_session_id");



ALTER TABLE ONLY "public"."services"
    ADD CONSTRAINT "services_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."services"
    ADD CONSTRAINT "services_slug_key" UNIQUE ("slug");



ALTER TABLE ONLY "public"."site_content"
    ADD CONSTRAINT "site_content_pkey" PRIMARY KEY ("page", "lang", "key");



CREATE INDEX "blog_posts_lang_published_idx" ON "public"."blog_posts" USING "btree" ("lang", "is_published");



CREATE UNIQUE INDEX "campaign_leads_unsubscribe_token_idx" ON "public"."campaign_leads" USING "btree" ("unsubscribe_token");



CREATE UNIQUE INDEX "goals_course_unique" ON "public"."goals" USING "btree" ("user_id", "course_id") WHERE ("module_id" IS NULL);



CREATE UNIQUE INDEX "goals_module_unique" ON "public"."goals" USING "btree" ("user_id", "course_id", "module_id") WHERE ("module_id" IS NOT NULL);



CREATE INDEX "idx_cohorts_course_id" ON "public"."cohorts" USING "btree" ("course_id");



CREATE UNIQUE INDEX "idx_cohorts_default" ON "public"."cohorts" USING "btree" ("course_id") WHERE ("is_default" = true);



CREATE UNIQUE INDEX "idx_coupons_code_upper" ON "public"."coupons" USING "btree" ("upper"("code")) WHERE ("deleted_at" IS NULL);



CREATE INDEX "idx_courses_language" ON "public"."courses" USING "btree" ("language");



CREATE UNIQUE INDEX "idx_enrollments_stripe_session" ON "public"."enrollments" USING "btree" ("stripe_session_id") WHERE ("stripe_session_id" IS NOT NULL);



CREATE UNIQUE INDEX "idx_profiles_unsubscribe_token" ON "public"."profiles" USING "btree" ("unsubscribe_token");



CREATE INDEX "idx_reviews_course_status" ON "public"."reviews" USING "btree" ("course_id", "status");



CREATE INDEX "idx_reviews_service_status" ON "public"."reviews" USING "btree" ("service_id", "status");



CREATE UNIQUE INDEX "profiles_discord_user_id_key" ON "public"."profiles" USING "btree" ("discord_user_id") WHERE ("discord_user_id" IS NOT NULL);



CREATE UNIQUE INDEX "reviews_unique_user_course" ON "public"."reviews" USING "btree" ("user_id", "course_id") WHERE (("course_id" IS NOT NULL) AND ("user_id" IS NOT NULL));



CREATE UNIQUE INDEX "reviews_unique_user_service" ON "public"."reviews" USING "btree" ("user_id", "service_id") WHERE (("service_id" IS NOT NULL) AND ("user_id" IS NOT NULL));



CREATE OR REPLACE TRIGGER "campaigns_updated_at" BEFORE UPDATE ON "public"."campaigns" FOR EACH ROW EXECUTE FUNCTION "public"."set_updated_at"();



CREATE OR REPLACE TRIGGER "enforce_event_capacity" BEFORE INSERT ON "public"."event_signups" FOR EACH ROW EXECUTE FUNCTION "public"."enforce_event_capacity"();



CREATE OR REPLACE TRIGGER "on_blog_post_discord_url" AFTER INSERT OR UPDATE OF "discord_url", "title", "slug" ON "public"."blog_posts" FOR EACH ROW EXECUTE FUNCTION "public"."sync_discord_channel_watch"();



CREATE OR REPLACE TRIGGER "protect_is_admin" BEFORE UPDATE ON "public"."profiles" FOR EACH ROW EXECUTE FUNCTION "public"."prevent_self_admin_escalation"();



ALTER TABLE ONLY "public"."blog_post_tags"
    ADD CONSTRAINT "blog_post_tags_post_id_fkey" FOREIGN KEY ("post_id") REFERENCES "public"."blog_posts"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."blog_post_tags"
    ADD CONSTRAINT "blog_post_tags_tag_id_fkey" FOREIGN KEY ("tag_id") REFERENCES "public"."blog_tags"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."blog_posts"
    ADD CONSTRAINT "blog_posts_author_id_fkey" FOREIGN KEY ("author_id") REFERENCES "auth"."users"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."campaign_actions_log"
    ADD CONSTRAINT "campaign_actions_log_campaign_id_fkey" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaigns"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."campaign_emails"
    ADD CONSTRAINT "campaign_emails_campaign_id_fkey" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaigns"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."campaign_emails"
    ADD CONSTRAINT "campaign_emails_sent_email_id_fkey" FOREIGN KEY ("sent_email_id") REFERENCES "public"."sent_emails"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."campaign_items"
    ADD CONSTRAINT "campaign_items_campaign_id_fkey" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaigns"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."campaign_leads"
    ADD CONSTRAINT "campaign_leads_campaign_id_fkey" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaigns"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."campaign_leads"
    ADD CONSTRAINT "campaign_leads_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."profiles"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."campaigns"
    ADD CONSTRAINT "campaigns_coupon_id_fkey" FOREIGN KEY ("coupon_id") REFERENCES "public"."coupons"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."campaigns"
    ADD CONSTRAINT "campaigns_freebie_course_id_fkey" FOREIGN KEY ("freebie_course_id") REFERENCES "public"."courses"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."cohorts"
    ADD CONSTRAINT "cohorts_course_id_fkey" FOREIGN KEY ("course_id") REFERENCES "public"."courses"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."consents"
    ADD CONSTRAINT "consents_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."profiles"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."course_resources"
    ADD CONSTRAINT "course_resources_course_id_fkey" FOREIGN KEY ("course_id") REFERENCES "public"."courses"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."discord_user_roles"
    ADD CONSTRAINT "discord_user_roles_course_id_fkey" FOREIGN KEY ("course_id") REFERENCES "public"."courses"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."discord_user_roles"
    ADD CONSTRAINT "discord_user_roles_module_id_fkey" FOREIGN KEY ("module_id") REFERENCES "public"."modules"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."discord_user_roles"
    ADD CONSTRAINT "discord_user_roles_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."profiles"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."drip_reminder_sent"
    ADD CONSTRAINT "drip_reminder_sent_module_id_fkey" FOREIGN KEY ("module_id") REFERENCES "public"."modules"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."drip_reminder_sent"
    ADD CONSTRAINT "drip_reminder_sent_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."profiles"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."email_preferences"
    ADD CONSTRAINT "email_preferences_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."profiles"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."enrollments"
    ADD CONSTRAINT "enrollments_cohort_id_fkey" FOREIGN KEY ("cohort_id") REFERENCES "public"."cohorts"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."enrollments"
    ADD CONSTRAINT "enrollments_course_id_fkey" FOREIGN KEY ("course_id") REFERENCES "public"."courses"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."enrollments"
    ADD CONSTRAINT "enrollments_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."event_exceptions"
    ADD CONSTRAINT "event_exceptions_event_id_fkey" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."event_reminder_sent"
    ADD CONSTRAINT "event_reminder_sent_event_id_fkey" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."event_reminder_sent"
    ADD CONSTRAINT "event_reminder_sent_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."event_signups"
    ADD CONSTRAINT "event_signups_event_id_fkey" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."event_signups"
    ADD CONSTRAINT "event_signups_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."goals"
    ADD CONSTRAINT "goals_course_id_fkey" FOREIGN KEY ("course_id") REFERENCES "public"."courses"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."goals"
    ADD CONSTRAINT "goals_module_id_fkey" FOREIGN KEY ("module_id") REFERENCES "public"."modules"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."goals"
    ADD CONSTRAINT "goals_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."inactivity_reminder_sent"
    ADD CONSTRAINT "inactivity_reminder_sent_course_id_fkey" FOREIGN KEY ("course_id") REFERENCES "public"."courses"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."inactivity_reminder_sent"
    ADD CONSTRAINT "inactivity_reminder_sent_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."profiles"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."lesson_progress"
    ADD CONSTRAINT "lesson_progress_lesson_id_fkey" FOREIGN KEY ("lesson_id") REFERENCES "public"."lessons"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."lesson_progress"
    ADD CONSTRAINT "lesson_progress_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."lessons"
    ADD CONSTRAINT "lessons_module_id_fkey" FOREIGN KEY ("module_id") REFERENCES "public"."modules"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."modules"
    ADD CONSTRAINT "modules_course_id_fkey" FOREIGN KEY ("course_id") REFERENCES "public"."courses"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."payments"
    ADD CONSTRAINT "payments_course_id_fkey" FOREIGN KEY ("course_id") REFERENCES "public"."courses"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."payments"
    ADD CONSTRAINT "payments_service_id_fkey" FOREIGN KEY ("service_id") REFERENCES "public"."services"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."payments"
    ADD CONSTRAINT "payments_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."profiles"
    ADD CONSTRAINT "profiles_id_fkey" FOREIGN KEY ("id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."reflection_comments"
    ADD CONSTRAINT "reflection_comments_reflection_id_fkey" FOREIGN KEY ("reflection_id") REFERENCES "public"."reflections"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."reflection_comments"
    ADD CONSTRAINT "reflection_comments_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."reflection_reactions"
    ADD CONSTRAINT "reflection_reactions_reflection_id_fkey" FOREIGN KEY ("reflection_id") REFERENCES "public"."reflections"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."reflection_reactions"
    ADD CONSTRAINT "reflection_reactions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."reflections"
    ADD CONSTRAINT "reflections_lesson_id_fkey" FOREIGN KEY ("lesson_id") REFERENCES "public"."lessons"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."reflections"
    ADD CONSTRAINT "reflections_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."profiles"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."reviews"
    ADD CONSTRAINT "reviews_cohort_id_fkey" FOREIGN KEY ("cohort_id") REFERENCES "public"."cohorts"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."reviews"
    ADD CONSTRAINT "reviews_course_id_fkey" FOREIGN KEY ("course_id") REFERENCES "public"."courses"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."reviews"
    ADD CONSTRAINT "reviews_service_id_fkey" FOREIGN KEY ("service_id") REFERENCES "public"."services"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."reviews"
    ADD CONSTRAINT "reviews_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."profiles"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."sent_emails"
    ADD CONSTRAINT "sent_emails_course_id_fkey" FOREIGN KEY ("course_id") REFERENCES "public"."courses"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."service_bookings"
    ADD CONSTRAINT "service_bookings_service_id_fkey" FOREIGN KEY ("service_id") REFERENCES "public"."services"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."service_bookings"
    ADD CONSTRAINT "service_bookings_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."service_purchases"
    ADD CONSTRAINT "service_purchases_service_id_fkey" FOREIGN KEY ("service_id") REFERENCES "public"."services"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."service_purchases"
    ADD CONSTRAINT "service_purchases_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."services"
    ADD CONSTRAINT "services_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "public"."service_categories"("id") ON DELETE SET NULL;



CREATE POLICY "Admin full access blog_post_tags" ON "public"."blog_post_tags" USING ("public"."is_admin"()) WITH CHECK ("public"."is_admin"());



CREATE POLICY "Admin full access blog_posts" ON "public"."blog_posts" USING ("public"."is_admin"());



CREATE POLICY "Admin full access blog_tags" ON "public"."blog_tags" USING ("public"."is_admin"());



CREATE POLICY "Admin full access bookings" ON "public"."service_bookings" USING ("public"."is_admin"());



CREATE POLICY "Admin full access discord user roles" ON "public"."discord_user_roles" USING ((EXISTS ( SELECT 1
   FROM "public"."profiles"
  WHERE (("profiles"."id" = "auth"."uid"()) AND ("profiles"."is_admin" = true)))));



CREATE POLICY "Admin full access payments" ON "public"."payments" USING ("public"."is_admin"());



CREATE POLICY "Admin full access service_categories" ON "public"."service_categories" USING ("public"."is_admin"()) WITH CHECK ("public"."is_admin"());



CREATE POLICY "Admin full access service_purchases" ON "public"."service_purchases" USING ("public"."is_admin"()) WITH CHECK ("public"."is_admin"());



CREATE POLICY "Admin full access services" ON "public"."services" USING ("public"."is_admin"());



CREATE POLICY "Admin hanterar anmälningar" ON "public"."event_signups" TO "authenticated" USING ("public"."is_admin"()) WITH CHECK ("public"."is_admin"());



CREATE POLICY "Admin hanterar inställningar" ON "public"."admin_settings" TO "authenticated" USING ("public"."is_admin"());



CREATE POLICY "Admin hanterar kurser" ON "public"."courses" USING ("public"."is_admin"());



CREATE POLICY "Admin hanterar lektioner" ON "public"."lessons" TO "authenticated" USING ("public"."is_admin"()) WITH CHECK ("public"."is_admin"());



CREATE POLICY "Admin hanterar moduler" ON "public"."modules" USING ("public"."is_admin"());



CREATE POLICY "Admin hanterar resurser" ON "public"."course_resources" USING ("public"."is_admin"());



CREATE POLICY "Admin hanterar skickade mejl" ON "public"."sent_emails" USING ("public"."is_admin"());



CREATE POLICY "Admin hanterar undantag" ON "public"."event_exceptions" TO "authenticated" USING ("public"."is_admin"()) WITH CHECK ("public"."is_admin"());



CREATE POLICY "Admin kan se alla samtycken" ON "public"."consents" TO "authenticated" USING ((EXISTS ( SELECT 1
   FROM "public"."profiles"
  WHERE (("profiles"."id" = "auth"."uid"()) AND ("profiles"."is_admin" = true)))));



CREATE POLICY "Admin kan se skickade mejl" ON "public"."sent_emails" FOR SELECT TO "authenticated" USING ((EXISTS ( SELECT 1
   FROM "public"."profiles"
  WHERE (("profiles"."id" = "auth"."uid"()) AND ("profiles"."is_admin" = true)))));



CREATE POLICY "Admin reads admin and public" ON "public"."reflections" FOR SELECT USING ((("visibility" = ANY (ARRAY['admin'::"text", 'public'::"text"])) AND (EXISTS ( SELECT 1
   FROM "public"."profiles"
  WHERE (("profiles"."id" = "auth"."uid"()) AND ("profiles"."is_admin" = true))))));



CREATE POLICY "Admin ser alla anmälningar" ON "public"."enrollments" USING ("public"."is_admin"());



CREATE POLICY "Admin ser alla betalningar" ON "public"."payments" FOR SELECT USING ((EXISTS ( SELECT 1
   FROM "public"."profiles"
  WHERE (("profiles"."id" = "auth"."uid"()) AND ("profiles"."is_admin" = true)))));



CREATE POLICY "Admin ser alla e-postpreferenser" ON "public"."email_preferences" FOR SELECT USING ("public"."is_admin"());



CREATE POLICY "Admin ser alla profiler" ON "public"."profiles" USING ("public"."is_admin"());



CREATE POLICY "Admin ser drip-reminder-logg" ON "public"."drip_reminder_sent" TO "authenticated" USING ("public"."is_admin"());



CREATE POLICY "Admin ser elevframsteg" ON "public"."lesson_progress" FOR SELECT USING ("public"."is_admin"());



CREATE POLICY "Admin ser inactivity-reminder-logg" ON "public"."inactivity_reminder_sent" TO "authenticated" USING ("public"."is_admin"());



CREATE POLICY "Admins can delete signups" ON "public"."event_signups" FOR DELETE USING ((EXISTS ( SELECT 1
   FROM "public"."profiles"
  WHERE (("profiles"."id" = "auth"."uid"()) AND ("profiles"."is_admin" = true)))));



CREATE POLICY "Admins can manage events" ON "public"."events" USING ((EXISTS ( SELECT 1
   FROM "public"."profiles"
  WHERE (("profiles"."id" = "auth"."uid"()) AND ("profiles"."is_admin" = true)))));



CREATE POLICY "Admins can manage site_content" ON "public"."site_content" USING ("public"."is_admin"());



CREATE POLICY "Admins can view all signups" ON "public"."event_signups" FOR SELECT USING ((EXISTS ( SELECT 1
   FROM "public"."profiles"
  WHERE (("profiles"."id" = "auth"."uid"()) AND ("profiles"."is_admin" = true)))));



CREATE POLICY "Admins read all goals" ON "public"."goals" FOR SELECT USING ("public"."is_admin"());



CREATE POLICY "Alla ser förhandsvisningslektioner" ON "public"."lessons" FOR SELECT TO "authenticated", "anon" USING ((("is_free_preview" = true) AND (EXISTS ( SELECT 1
   FROM ("public"."modules" "m"
     JOIN "public"."courses" "c" ON (("c"."id" = "m"."course_id")))
  WHERE (("m"."id" = "lessons"."module_id") AND ("c"."is_published" = true))))));



CREATE POLICY "Alla ser moduler i publicerade kurser" ON "public"."modules" FOR SELECT USING ((EXISTS ( SELECT 1
   FROM "public"."courses" "c"
  WHERE (("c"."id" = "modules"."course_id") AND ("c"."is_published" = true)))));



CREATE POLICY "Alla ser publicerade kurser" ON "public"."courses" FOR SELECT USING (("is_published" = true));



CREATE POLICY "Alla ser resurser i publicerade kurser" ON "public"."course_resources" FOR SELECT USING ((EXISTS ( SELECT 1
   FROM "public"."courses" "c"
  WHERE (("c"."id" = "course_resources"."course_id") AND ("c"."is_published" = true)))));



CREATE POLICY "Anmälda ser kursens lektioner" ON "public"."lessons" FOR SELECT TO "authenticated" USING ((EXISTS ( SELECT 1
   FROM (("public"."modules" "m"
     JOIN "public"."courses" "c" ON (("c"."id" = "m"."course_id")))
     JOIN "public"."enrollments" "e" ON (("e"."course_id" = "m"."course_id")))
  WHERE (("m"."id" = "lessons"."module_id") AND ("c"."is_published" = true) AND ("e"."user_id" = ( SELECT "auth"."uid"() AS "uid")) AND ("e"."payment_status" = ANY (ARRAY['free'::"text", 'paid'::"text"]))))));



CREATE POLICY "Användare anmäler sig till gratiskurser" ON "public"."enrollments" FOR INSERT TO "authenticated" WITH CHECK (((( SELECT "auth"."uid"() AS "uid") = "user_id") AND (EXISTS ( SELECT 1
   FROM "public"."courses" "c"
  WHERE (("c"."id" = "enrollments"."course_id") AND ("c"."is_free" = true) AND ("c"."is_published" = true))))));



CREATE POLICY "Användare anmäler sig till gratisträffar" ON "public"."event_signups" FOR INSERT TO "authenticated" WITH CHECK (((( SELECT "auth"."uid"() AS "uid") = "user_id") AND ("amount_paid_cents" = 0) AND ("stripe_session_id" IS NULL) AND (EXISTS ( SELECT 1
   FROM "public"."events" "e"
  WHERE (("e"."id" = "event_signups"."event_id") AND ("e"."is_published" = true) AND ("e"."price_type" = ANY (ARRAY['free'::"text", 'donation'::"text"])))))));



CREATE POLICY "Användare avanmäler sig från gratisträffar" ON "public"."event_signups" FOR DELETE TO "authenticated" USING (((( SELECT "auth"."uid"() AS "uid") = "user_id") AND (EXISTS ( SELECT 1
   FROM "public"."events" "e"
  WHERE (("e"."id" = "event_signups"."event_id") AND ("e"."price_type" = ANY (ARRAY['free'::"text", 'donation'::"text"])))))));



CREATE POLICY "Användare hanterar egna e-postpreferenser" ON "public"."email_preferences" USING (("user_id" = "auth"."uid"())) WITH CHECK (("user_id" = "auth"."uid"()));



CREATE POLICY "Användare hanterar sitt framsteg" ON "public"."lesson_progress" USING (("auth"."uid"() = "user_id")) WITH CHECK (("auth"."uid"() = "user_id"));



CREATE POLICY "Användare kan hantera sina egna inställningar" ON "public"."email_preferences" TO "authenticated" USING (("user_id" = "auth"."uid"())) WITH CHECK (("user_id" = "auth"."uid"()));



CREATE POLICY "Användare kan radera egna kommentarer" ON "public"."reflection_comments" FOR DELETE TO "authenticated" USING (("auth"."uid"() = "user_id"));



CREATE POLICY "Användare kan se sina egna samtycken" ON "public"."consents" FOR SELECT TO "authenticated" USING (("user_id" = "auth"."uid"()));



CREATE POLICY "Användare ser egna betalningar" ON "public"."payments" FOR SELECT USING (("auth"."uid"() = "user_id"));



CREATE POLICY "Användare ser sin egen profil" ON "public"."profiles" FOR SELECT USING (("auth"."uid"() = "id"));



CREATE POLICY "Användare ser sina anmälningar" ON "public"."enrollments" FOR SELECT USING (("auth"."uid"() = "user_id"));



CREATE POLICY "Användare uppdaterar sin profil" ON "public"."profiles" FOR UPDATE USING (("auth"."uid"() = "id")) WITH CHECK (("auth"."uid"() = "id"));



CREATE POLICY "Blog categories public read" ON "public"."blog_tags" FOR SELECT USING (true);



CREATE POLICY "Blog post tags public read" ON "public"."blog_post_tags" FOR SELECT USING (true);



CREATE POLICY "Events are viewable by everyone" ON "public"."events" FOR SELECT USING (("is_published" = true));



CREATE POLICY "Exceptions viewable by everyone" ON "public"."event_exceptions" FOR SELECT USING (true);



CREATE POLICY "Kommentarer: ägare och admin läser" ON "public"."reflection_comments" FOR SELECT TO "authenticated" USING (("public"."is_admin"() OR (EXISTS ( SELECT 1
   FROM "public"."reflections" "r"
  WHERE (("r"."id" = "reflection_comments"."reflection_id") AND ("r"."user_id" = ( SELECT "auth"."uid"() AS "uid")))))));



CREATE POLICY "Kommentarer: ägare och admin skriver" ON "public"."reflection_comments" FOR INSERT TO "authenticated" WITH CHECK (((( SELECT "auth"."uid"() AS "uid") = "user_id") AND ("public"."is_admin"() OR (EXISTS ( SELECT 1
   FROM "public"."reflections" "r"
  WHERE (("r"."id" = "reflection_comments"."reflection_id") AND ("r"."user_id" = ( SELECT "auth"."uid"() AS "uid"))))))));



CREATE POLICY "Own reflections deletable" ON "public"."reflections" FOR DELETE USING (("user_id" = "auth"."uid"()));



CREATE POLICY "Own reflections readable" ON "public"."reflections" FOR SELECT USING (("user_id" = "auth"."uid"()));



CREATE POLICY "Own reflections updatable" ON "public"."reflections" FOR UPDATE USING (("user_id" = "auth"."uid"()));



CREATE POLICY "Own reflections writable" ON "public"."reflections" FOR INSERT WITH CHECK (("user_id" = "auth"."uid"()));



CREATE POLICY "Public can read site_content" ON "public"."site_content" FOR SELECT USING (true);



CREATE POLICY "Public read site settings" ON "public"."admin_settings" FOR SELECT TO "authenticated", "anon" USING (("key" <> '_srk'::"text"));



CREATE POLICY "Public reflections readable" ON "public"."reflections" FOR SELECT USING (("visibility" = 'public'::"text"));



CREATE POLICY "Publicerade blogginlägg synliga för alla" ON "public"."blog_posts" FOR SELECT USING (("is_published" = true));



CREATE POLICY "Publicerade tjänster synliga för alla" ON "public"."services" FOR SELECT USING (("is_published" = true));



CREATE POLICY "Reaktioner: hantera egna på synliga reflektioner" ON "public"."reflection_reactions" TO "authenticated" USING ((( SELECT "auth"."uid"() AS "uid") = "user_id")) WITH CHECK (((( SELECT "auth"."uid"() AS "uid") = "user_id") AND ("public"."is_admin"() OR (EXISTS ( SELECT 1
   FROM "public"."reflections" "r"
  WHERE (("r"."id" = "reflection_reactions"."reflection_id") AND ("r"."user_id" = ( SELECT "auth"."uid"() AS "uid"))))))));



CREATE POLICY "Reaktioner: ägare och admin läser" ON "public"."reflection_reactions" FOR SELECT TO "authenticated" USING (("public"."is_admin"() OR (EXISTS ( SELECT 1
   FROM "public"."reflections" "r"
  WHERE (("r"."id" = "reflection_reactions"."reflection_id") AND ("r"."user_id" = ( SELECT "auth"."uid"() AS "uid")))))));



CREATE POLICY "Service categories public read" ON "public"."service_categories" FOR SELECT USING (true);



CREATE POLICY "Users can create bookings" ON "public"."service_bookings" FOR INSERT TO "authenticated" WITH CHECK (((( SELECT "auth"."uid"() AS "uid") = "user_id") AND ("status" = 'pending'::"text") AND ("booked_at" IS NULL)));



CREATE POLICY "Users can view own discord roles" ON "public"."discord_user_roles" FOR SELECT USING (("user_id" = "auth"."uid"()));



CREATE POLICY "Users can view their own signups" ON "public"."event_signups" FOR SELECT USING (("auth"."uid"() = "user_id"));



CREATE POLICY "Users manage own goals" ON "public"."goals" TO "authenticated" USING (("user_id" = "auth"."uid"())) WITH CHECK (("user_id" = "auth"."uid"()));



CREATE POLICY "Users see own bookings" ON "public"."service_bookings" FOR SELECT USING (("auth"."uid"() = "user_id"));



CREATE POLICY "Users see own service purchases" ON "public"."service_purchases" FOR SELECT USING (("auth"."uid"() = "user_id"));



CREATE POLICY "admin_all_campaign_actions_log" ON "public"."campaign_actions_log" TO "authenticated" USING ((EXISTS ( SELECT 1
   FROM "public"."profiles"
  WHERE (("profiles"."id" = "auth"."uid"()) AND ("profiles"."is_admin" = true))))) WITH CHECK ((EXISTS ( SELECT 1
   FROM "public"."profiles"
  WHERE (("profiles"."id" = "auth"."uid"()) AND ("profiles"."is_admin" = true)))));



CREATE POLICY "admin_all_campaign_emails" ON "public"."campaign_emails" TO "authenticated" USING ((EXISTS ( SELECT 1
   FROM "public"."profiles"
  WHERE (("profiles"."id" = "auth"."uid"()) AND ("profiles"."is_admin" = true))))) WITH CHECK ((EXISTS ( SELECT 1
   FROM "public"."profiles"
  WHERE (("profiles"."id" = "auth"."uid"()) AND ("profiles"."is_admin" = true)))));



CREATE POLICY "admin_all_campaign_items" ON "public"."campaign_items" TO "authenticated" USING ((EXISTS ( SELECT 1
   FROM "public"."profiles"
  WHERE (("profiles"."id" = "auth"."uid"()) AND ("profiles"."is_admin" = true))))) WITH CHECK ((EXISTS ( SELECT 1
   FROM "public"."profiles"
  WHERE (("profiles"."id" = "auth"."uid"()) AND ("profiles"."is_admin" = true)))));



CREATE POLICY "admin_all_campaigns" ON "public"."campaigns" TO "authenticated" USING ((EXISTS ( SELECT 1
   FROM "public"."profiles"
  WHERE (("profiles"."id" = "auth"."uid"()) AND ("profiles"."is_admin" = true))))) WITH CHECK ((EXISTS ( SELECT 1
   FROM "public"."profiles"
  WHERE (("profiles"."id" = "auth"."uid"()) AND ("profiles"."is_admin" = true)))));



CREATE POLICY "admin_all_coupons" ON "public"."coupons" TO "authenticated" USING ("public"."is_admin"()) WITH CHECK ("public"."is_admin"());



CREATE POLICY "admin_only" ON "public"."discord_channel_watch" USING ((EXISTS ( SELECT 1
   FROM "public"."profiles"
  WHERE (("profiles"."id" = "auth"."uid"()) AND ("profiles"."is_admin" = true)))));



CREATE POLICY "admin_read_campaign_leads" ON "public"."campaign_leads" FOR SELECT TO "authenticated" USING ((EXISTS ( SELECT 1
   FROM "public"."profiles"
  WHERE (("profiles"."id" = "auth"."uid"()) AND ("profiles"."is_admin" = true)))));



ALTER TABLE "public"."admin_settings" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."blog_post_tags" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."blog_posts" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."blog_tags" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."campaign_actions_log" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."campaign_emails" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."campaign_items" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."campaign_leads" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."campaigns" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."cohorts" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "cohorts_admin" ON "public"."cohorts" USING ("public"."is_admin"());



CREATE POLICY "cohorts_select" ON "public"."cohorts" FOR SELECT USING (true);



ALTER TABLE "public"."consents" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."coupons" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."course_resources" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."courses" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."discord_channel_watch" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."discord_user_roles" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."drip_reminder_sent" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."email_preferences" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."enrollments" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."event_exceptions" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."event_reminder_sent" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."event_signups" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."events" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."goals" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."inactivity_reminder_sent" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."lesson_progress" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."lessons" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."modules" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."payments" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."profiles" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "public_read_active_campaigns" ON "public"."campaigns" FOR SELECT TO "authenticated", "anon" USING (("status" = 'active'::"text"));



CREATE POLICY "public_read_campaign_items" ON "public"."campaign_items" FOR SELECT TO "authenticated", "anon" USING ((EXISTS ( SELECT 1
   FROM "public"."campaigns" "c"
  WHERE (("c"."id" = "campaign_items"."campaign_id") AND ("c"."status" = 'active'::"text")))));



ALTER TABLE "public"."reflection_comments" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."reflection_reactions" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."reflections" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."reviews" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "reviews_admin" ON "public"."reviews" USING ("public"."is_admin"());



CREATE POLICY "reviews_insert" ON "public"."reviews" FOR INSERT TO "authenticated" WITH CHECK ((("user_id" = ( SELECT "auth"."uid"() AS "uid")) AND ("status" = ANY (ARRAY['draft'::"public"."review_status", 'pending'::"public"."review_status"])) AND ("approved_at" IS NULL)));



CREATE POLICY "reviews_select" ON "public"."reviews" FOR SELECT USING (((("user_id" IS NOT NULL) AND ("user_id" = "auth"."uid"())) OR ("status" = 'approved'::"public"."review_status")));



CREATE POLICY "reviews_update_own" ON "public"."reviews" FOR UPDATE TO "authenticated" USING ((("user_id" = ( SELECT "auth"."uid"() AS "uid")) AND ("status" = ANY (ARRAY['draft'::"public"."review_status", 'pending'::"public"."review_status"])))) WITH CHECK ((("user_id" = ( SELECT "auth"."uid"() AS "uid")) AND ("status" = ANY (ARRAY['draft'::"public"."review_status", 'pending'::"public"."review_status"])) AND ("approved_at" IS NULL)));



ALTER TABLE "public"."sent_emails" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."service_bookings" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."service_categories" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "service_only" ON "public"."event_reminder_sent" USING (false);



ALTER TABLE "public"."service_purchases" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."services" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."site_content" ENABLE ROW LEVEL SECURITY;


GRANT USAGE ON SCHEMA "public" TO "postgres";
GRANT USAGE ON SCHEMA "public" TO "anon";
GRANT USAGE ON SCHEMA "public" TO "authenticated";
GRANT USAGE ON SCHEMA "public" TO "service_role";



REVOKE ALL ON FUNCTION "public"."_decrement_coupon_uses"("p_code" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."_decrement_coupon_uses"("p_code" "text") TO "service_role";



REVOKE ALL ON FUNCTION "public"."_increment_coupon_uses"("p_coupon_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."_increment_coupon_uses"("p_coupon_id" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."delete_campaign"("p_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."delete_campaign"("p_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."delete_campaign"("p_id" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."delete_coupon"("p_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."delete_coupon"("p_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."delete_coupon"("p_id" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."delete_user"("target_user_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."delete_user"("target_user_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."delete_user"("target_user_id" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."enforce_event_capacity"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."enforce_event_capacity"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."ensure_profile"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."ensure_profile"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."ensure_profile"() TO "service_role";



GRANT ALL ON TABLE "public"."events" TO "anon";
GRANT ALL ON TABLE "public"."events" TO "authenticated";
GRANT ALL ON TABLE "public"."events" TO "service_role";



REVOKE ALL ON FUNCTION "public"."event_last_date"("e" "public"."events") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."event_last_date"("e" "public"."events") TO "service_role";



REVOKE ALL ON FUNCTION "public"."get_admin_campaign_detail"("p_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."get_admin_campaign_detail"("p_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."get_admin_campaign_detail"("p_id" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."get_admin_campaigns"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."get_admin_campaigns"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."get_admin_campaigns"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."get_admin_coupons"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."get_admin_coupons"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."get_admin_coupons"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."get_admin_payments"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."get_admin_payments"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."get_admin_payments"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."get_admin_users"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."get_admin_users"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."get_admin_users"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."get_all_reflections_for_admin"("p_admin_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."get_all_reflections_for_admin"("p_admin_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."get_all_reflections_for_admin"("p_admin_id" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."get_campaign_analytics"("p_campaign_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."get_campaign_analytics"("p_campaign_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."get_campaign_analytics"("p_campaign_id" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."get_course_outline"("p_course_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."get_course_outline"("p_course_id" "uuid") TO "service_role";
GRANT ALL ON FUNCTION "public"."get_course_outline"("p_course_id" "uuid") TO "anon";
GRANT ALL ON FUNCTION "public"."get_course_outline"("p_course_id" "uuid") TO "authenticated";



REVOKE ALL ON FUNCTION "public"."get_drip_reminder_fixed"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."get_drip_reminder_fixed"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."get_drip_reminder_relative"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."get_drip_reminder_relative"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."get_event_reminders"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."get_event_reminders"() TO "service_role";



GRANT ALL ON FUNCTION "public"."get_event_signup_count"("p_event_id" "uuid", "p_event_date" "date") TO "anon";
GRANT ALL ON FUNCTION "public"."get_event_signup_count"("p_event_id" "uuid", "p_event_date" "date") TO "authenticated";
GRANT ALL ON FUNCTION "public"."get_event_signup_count"("p_event_id" "uuid", "p_event_date" "date") TO "service_role";



REVOKE ALL ON FUNCTION "public"."get_inactivity_reminders"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."get_inactivity_reminders"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."get_public_campaign"("p_slug" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."get_public_campaign"("p_slug" "text") TO "service_role";



REVOKE ALL ON FUNCTION "public"."get_reflections_for_lesson"("p_lesson_id" "uuid", "p_user_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."get_reflections_for_lesson"("p_lesson_id" "uuid", "p_user_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."get_reflections_for_lesson"("p_lesson_id" "uuid", "p_user_id" "uuid") TO "service_role";



GRANT ALL ON FUNCTION "public"."handle_new_user"() TO "anon";
GRANT ALL ON FUNCTION "public"."handle_new_user"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."handle_new_user"() TO "service_role";



GRANT ALL ON FUNCTION "public"."is_admin"() TO "anon";
GRANT ALL ON FUNCTION "public"."is_admin"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."is_admin"() TO "service_role";



GRANT ALL ON FUNCTION "public"."prevent_self_admin_escalation"() TO "anon";
GRANT ALL ON FUNCTION "public"."prevent_self_admin_escalation"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."prevent_self_admin_escalation"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."process_campaign_lifecycle"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."process_campaign_lifecycle"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."process_scheduled_blog_posts"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."process_scheduled_blog_posts"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."reset_coupon_uses"("p_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."reset_coupon_uses"("p_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."reset_coupon_uses"("p_id" "uuid") TO "service_role";



GRANT ALL ON FUNCTION "public"."set_updated_at"() TO "anon";
GRANT ALL ON FUNCTION "public"."set_updated_at"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."set_updated_at"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."sync_campaign_emails"("p_campaign_id" "uuid", "p_emails" "jsonb") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."sync_campaign_emails"("p_campaign_id" "uuid", "p_emails" "jsonb") TO "authenticated";
GRANT ALL ON FUNCTION "public"."sync_campaign_emails"("p_campaign_id" "uuid", "p_emails" "jsonb") TO "service_role";



REVOKE ALL ON FUNCTION "public"."sync_campaign_items"("p_campaign_id" "uuid", "p_items" "jsonb") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."sync_campaign_items"("p_campaign_id" "uuid", "p_items" "jsonb") TO "authenticated";
GRANT ALL ON FUNCTION "public"."sync_campaign_items"("p_campaign_id" "uuid", "p_items" "jsonb") TO "service_role";



GRANT ALL ON FUNCTION "public"."sync_discord_channel_watch"() TO "anon";
GRANT ALL ON FUNCTION "public"."sync_discord_channel_watch"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."sync_discord_channel_watch"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."update_payment_note"("p_payment_id" "uuid", "p_note" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."update_payment_note"("p_payment_id" "uuid", "p_note" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."update_payment_note"("p_payment_id" "uuid", "p_note" "text") TO "service_role";



REVOKE ALL ON FUNCTION "public"."upsert_campaign"("p_id" "uuid", "p_name" "text", "p_slug" "text", "p_title" "text", "p_title_en" "text", "p_description" "text", "p_description_en" "text", "p_body" "text", "p_body_en" "text", "p_cover_image_url" "text", "p_video_url" "text", "p_coupon_id" "uuid", "p_starts_at" timestamp with time zone, "p_ends_at" timestamp with time zone, "p_status" "text", "p_auto_activate" boolean, "p_freebie_type" "text", "p_freebie_file_url" "text", "p_freebie_course_id" "uuid", "p_freebie_title" "text", "p_freebie_title_en" "text", "p_freebie_description" "text", "p_freebie_description_en" "text", "p_freebie_cover_image_url" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."upsert_campaign"("p_id" "uuid", "p_name" "text", "p_slug" "text", "p_title" "text", "p_title_en" "text", "p_description" "text", "p_description_en" "text", "p_body" "text", "p_body_en" "text", "p_cover_image_url" "text", "p_video_url" "text", "p_coupon_id" "uuid", "p_starts_at" timestamp with time zone, "p_ends_at" timestamp with time zone, "p_status" "text", "p_auto_activate" boolean, "p_freebie_type" "text", "p_freebie_file_url" "text", "p_freebie_course_id" "uuid", "p_freebie_title" "text", "p_freebie_title_en" "text", "p_freebie_description" "text", "p_freebie_description_en" "text", "p_freebie_cover_image_url" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."upsert_campaign"("p_id" "uuid", "p_name" "text", "p_slug" "text", "p_title" "text", "p_title_en" "text", "p_description" "text", "p_description_en" "text", "p_body" "text", "p_body_en" "text", "p_cover_image_url" "text", "p_video_url" "text", "p_coupon_id" "uuid", "p_starts_at" timestamp with time zone, "p_ends_at" timestamp with time zone, "p_status" "text", "p_auto_activate" boolean, "p_freebie_type" "text", "p_freebie_file_url" "text", "p_freebie_course_id" "uuid", "p_freebie_title" "text", "p_freebie_title_en" "text", "p_freebie_description" "text", "p_freebie_description_en" "text", "p_freebie_cover_image_url" "text") TO "service_role";



REVOKE ALL ON FUNCTION "public"."upsert_coupon"("p_id" "uuid", "p_code" "text", "p_discount_type" "text", "p_discount_value" integer, "p_currency" "text", "p_max_uses" integer, "p_valid_from" timestamp with time zone, "p_valid_to" timestamp with time zone, "p_course_ids" "uuid"[], "p_purchase_types" "text"[], "p_min_amount_cents" integer, "p_campaign_name" "text", "p_is_active" boolean, "p_service_ids" "uuid"[], "p_customer_type" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."upsert_coupon"("p_id" "uuid", "p_code" "text", "p_discount_type" "text", "p_discount_value" integer, "p_currency" "text", "p_max_uses" integer, "p_valid_from" timestamp with time zone, "p_valid_to" timestamp with time zone, "p_course_ids" "uuid"[], "p_purchase_types" "text"[], "p_min_amount_cents" integer, "p_campaign_name" "text", "p_is_active" boolean, "p_service_ids" "uuid"[], "p_customer_type" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."upsert_coupon"("p_id" "uuid", "p_code" "text", "p_discount_type" "text", "p_discount_value" integer, "p_currency" "text", "p_max_uses" integer, "p_valid_from" timestamp with time zone, "p_valid_to" timestamp with time zone, "p_course_ids" "uuid"[], "p_purchase_types" "text"[], "p_min_amount_cents" integer, "p_campaign_name" "text", "p_is_active" boolean, "p_service_ids" "uuid"[], "p_customer_type" "text") TO "service_role";



GRANT ALL ON FUNCTION "public"."validate_coupon"("p_code" "text", "p_course_id" "uuid", "p_purchase_type" "text", "p_amount_cents" integer, "p_service_id" "uuid", "p_customer_type" "text") TO "anon";
GRANT ALL ON FUNCTION "public"."validate_coupon"("p_code" "text", "p_course_id" "uuid", "p_purchase_type" "text", "p_amount_cents" integer, "p_service_id" "uuid", "p_customer_type" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."validate_coupon"("p_code" "text", "p_course_id" "uuid", "p_purchase_type" "text", "p_amount_cents" integer, "p_service_id" "uuid", "p_customer_type" "text") TO "service_role";



GRANT ALL ON TABLE "public"."admin_settings" TO "anon";
GRANT ALL ON TABLE "public"."admin_settings" TO "authenticated";
GRANT ALL ON TABLE "public"."admin_settings" TO "service_role";



GRANT ALL ON TABLE "public"."blog_post_tags" TO "anon";
GRANT ALL ON TABLE "public"."blog_post_tags" TO "authenticated";
GRANT ALL ON TABLE "public"."blog_post_tags" TO "service_role";



GRANT ALL ON TABLE "public"."blog_posts" TO "anon";
GRANT ALL ON TABLE "public"."blog_posts" TO "authenticated";
GRANT ALL ON TABLE "public"."blog_posts" TO "service_role";



GRANT ALL ON TABLE "public"."blog_tags" TO "anon";
GRANT ALL ON TABLE "public"."blog_tags" TO "authenticated";
GRANT ALL ON TABLE "public"."blog_tags" TO "service_role";



GRANT ALL ON TABLE "public"."campaign_actions_log" TO "anon";
GRANT ALL ON TABLE "public"."campaign_actions_log" TO "authenticated";
GRANT ALL ON TABLE "public"."campaign_actions_log" TO "service_role";



GRANT ALL ON TABLE "public"."campaign_emails" TO "anon";
GRANT ALL ON TABLE "public"."campaign_emails" TO "authenticated";
GRANT ALL ON TABLE "public"."campaign_emails" TO "service_role";



GRANT ALL ON TABLE "public"."campaign_items" TO "anon";
GRANT ALL ON TABLE "public"."campaign_items" TO "authenticated";
GRANT ALL ON TABLE "public"."campaign_items" TO "service_role";



GRANT ALL ON TABLE "public"."campaign_leads" TO "anon";
GRANT ALL ON TABLE "public"."campaign_leads" TO "authenticated";
GRANT ALL ON TABLE "public"."campaign_leads" TO "service_role";



GRANT ALL ON TABLE "public"."campaigns" TO "anon";
GRANT ALL ON TABLE "public"."campaigns" TO "authenticated";
GRANT ALL ON TABLE "public"."campaigns" TO "service_role";



GRANT ALL ON TABLE "public"."cohorts" TO "anon";
GRANT ALL ON TABLE "public"."cohorts" TO "authenticated";
GRANT ALL ON TABLE "public"."cohorts" TO "service_role";



GRANT ALL ON TABLE "public"."consents" TO "anon";
GRANT ALL ON TABLE "public"."consents" TO "authenticated";
GRANT ALL ON TABLE "public"."consents" TO "service_role";



GRANT ALL ON TABLE "public"."coupons" TO "anon";
GRANT ALL ON TABLE "public"."coupons" TO "authenticated";
GRANT ALL ON TABLE "public"."coupons" TO "service_role";



GRANT ALL ON TABLE "public"."course_resources" TO "anon";
GRANT ALL ON TABLE "public"."course_resources" TO "authenticated";
GRANT ALL ON TABLE "public"."course_resources" TO "service_role";



GRANT ALL ON TABLE "public"."courses" TO "anon";
GRANT ALL ON TABLE "public"."courses" TO "authenticated";
GRANT ALL ON TABLE "public"."courses" TO "service_role";



GRANT ALL ON TABLE "public"."discord_channel_watch" TO "anon";
GRANT ALL ON TABLE "public"."discord_channel_watch" TO "authenticated";
GRANT ALL ON TABLE "public"."discord_channel_watch" TO "service_role";



GRANT ALL ON TABLE "public"."discord_user_roles" TO "anon";
GRANT ALL ON TABLE "public"."discord_user_roles" TO "authenticated";
GRANT ALL ON TABLE "public"."discord_user_roles" TO "service_role";



GRANT ALL ON TABLE "public"."drip_reminder_sent" TO "anon";
GRANT ALL ON TABLE "public"."drip_reminder_sent" TO "authenticated";
GRANT ALL ON TABLE "public"."drip_reminder_sent" TO "service_role";



GRANT ALL ON TABLE "public"."email_preferences" TO "anon";
GRANT ALL ON TABLE "public"."email_preferences" TO "authenticated";
GRANT ALL ON TABLE "public"."email_preferences" TO "service_role";



GRANT ALL ON TABLE "public"."enrollments" TO "anon";
GRANT ALL ON TABLE "public"."enrollments" TO "authenticated";
GRANT ALL ON TABLE "public"."enrollments" TO "service_role";



GRANT ALL ON TABLE "public"."event_exceptions" TO "anon";
GRANT ALL ON TABLE "public"."event_exceptions" TO "authenticated";
GRANT ALL ON TABLE "public"."event_exceptions" TO "service_role";



GRANT ALL ON TABLE "public"."event_reminder_sent" TO "anon";
GRANT ALL ON TABLE "public"."event_reminder_sent" TO "authenticated";
GRANT ALL ON TABLE "public"."event_reminder_sent" TO "service_role";



GRANT ALL ON TABLE "public"."event_signups" TO "anon";
GRANT ALL ON TABLE "public"."event_signups" TO "authenticated";
GRANT ALL ON TABLE "public"."event_signups" TO "service_role";



GRANT ALL ON TABLE "public"."goals" TO "anon";
GRANT ALL ON TABLE "public"."goals" TO "authenticated";
GRANT ALL ON TABLE "public"."goals" TO "service_role";



GRANT ALL ON TABLE "public"."inactivity_reminder_sent" TO "anon";
GRANT ALL ON TABLE "public"."inactivity_reminder_sent" TO "authenticated";
GRANT ALL ON TABLE "public"."inactivity_reminder_sent" TO "service_role";



GRANT ALL ON TABLE "public"."lesson_progress" TO "anon";
GRANT ALL ON TABLE "public"."lesson_progress" TO "authenticated";
GRANT ALL ON TABLE "public"."lesson_progress" TO "service_role";



GRANT ALL ON TABLE "public"."lessons" TO "anon";
GRANT ALL ON TABLE "public"."lessons" TO "authenticated";
GRANT ALL ON TABLE "public"."lessons" TO "service_role";



GRANT ALL ON TABLE "public"."modules" TO "anon";
GRANT ALL ON TABLE "public"."modules" TO "authenticated";
GRANT ALL ON TABLE "public"."modules" TO "service_role";



GRANT ALL ON TABLE "public"."payments" TO "anon";
GRANT ALL ON TABLE "public"."payments" TO "authenticated";
GRANT ALL ON TABLE "public"."payments" TO "service_role";



GRANT SELECT,REFERENCES,DELETE,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."profiles" TO "anon";
GRANT SELECT,REFERENCES,DELETE,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."profiles" TO "authenticated";
GRANT ALL ON TABLE "public"."profiles" TO "service_role";



GRANT UPDATE("name") ON TABLE "public"."profiles" TO "authenticated";



GRANT UPDATE("preferred_language") ON TABLE "public"."profiles" TO "authenticated";



GRANT UPDATE("preferred_currency") ON TABLE "public"."profiles" TO "authenticated";



GRANT UPDATE("show_vat") ON TABLE "public"."profiles" TO "authenticated";



GRANT ALL ON TABLE "public"."reflection_comments" TO "anon";
GRANT ALL ON TABLE "public"."reflection_comments" TO "authenticated";
GRANT ALL ON TABLE "public"."reflection_comments" TO "service_role";



GRANT ALL ON TABLE "public"."reflection_reactions" TO "anon";
GRANT ALL ON TABLE "public"."reflection_reactions" TO "authenticated";
GRANT ALL ON TABLE "public"."reflection_reactions" TO "service_role";



GRANT ALL ON TABLE "public"."reflections" TO "anon";
GRANT ALL ON TABLE "public"."reflections" TO "authenticated";
GRANT ALL ON TABLE "public"."reflections" TO "service_role";



GRANT ALL ON TABLE "public"."reviews" TO "anon";
GRANT ALL ON TABLE "public"."reviews" TO "authenticated";
GRANT ALL ON TABLE "public"."reviews" TO "service_role";



GRANT ALL ON TABLE "public"."sent_emails" TO "anon";
GRANT ALL ON TABLE "public"."sent_emails" TO "authenticated";
GRANT ALL ON TABLE "public"."sent_emails" TO "service_role";



GRANT ALL ON TABLE "public"."service_bookings" TO "anon";
GRANT ALL ON TABLE "public"."service_bookings" TO "authenticated";
GRANT ALL ON TABLE "public"."service_bookings" TO "service_role";



GRANT ALL ON TABLE "public"."service_categories" TO "anon";
GRANT ALL ON TABLE "public"."service_categories" TO "authenticated";
GRANT ALL ON TABLE "public"."service_categories" TO "service_role";



GRANT ALL ON TABLE "public"."service_purchases" TO "anon";
GRANT ALL ON TABLE "public"."service_purchases" TO "authenticated";
GRANT ALL ON TABLE "public"."service_purchases" TO "service_role";



GRANT ALL ON TABLE "public"."services" TO "anon";
GRANT ALL ON TABLE "public"."services" TO "authenticated";
GRANT ALL ON TABLE "public"."services" TO "service_role";



GRANT ALL ON TABLE "public"."site_content" TO "anon";
GRANT ALL ON TABLE "public"."site_content" TO "authenticated";
GRANT ALL ON TABLE "public"."site_content" TO "service_role";



ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON SEQUENCES TO "postgres";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON SEQUENCES TO "anon";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON SEQUENCES TO "authenticated";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON SEQUENCES TO "service_role";






ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON FUNCTIONS TO "postgres";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON FUNCTIONS TO "service_role";






ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON TABLES TO "postgres";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT MAINTAIN ON TABLES TO "anon";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT MAINTAIN ON TABLES TO "authenticated";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON TABLES TO "service_role";








-- ── 2. Outside public ───────────────────────────────────────────────────────
-- (search_path is empty after the dump above — everything below is fully qualified.)

-- 2a. Profile is created automatically on sign-up
DROP TRIGGER IF EXISTS "on_auth_user_created" ON "auth"."users";
CREATE TRIGGER "on_auth_user_created"
  AFTER INSERT ON "auth"."users"
  FOR EACH ROW EXECUTE FUNCTION "public"."handle_new_user"();

-- 2b. Public media bucket. Public URLs work without a policy; listing,
--     upload and deletion are admin-only. Never put paid material here.
INSERT INTO "storage"."buckets" ("id", "name", "public")
VALUES ('media', 'media', true)
ON CONFLICT ("id") DO NOTHING;

DROP POLICY IF EXISTS "Admin kan ladda upp" ON "storage"."objects";
CREATE POLICY "Admin kan ladda upp" ON "storage"."objects"
  FOR INSERT TO "authenticated"
  WITH CHECK ((("bucket_id" = 'media'::"text") AND (EXISTS ( SELECT 1
   FROM "public"."profiles"
  WHERE (("profiles"."id" = "auth"."uid"()) AND ("profiles"."is_admin" = true))))));

DROP POLICY IF EXISTS "Admin kan radera" ON "storage"."objects";
CREATE POLICY "Admin kan radera" ON "storage"."objects"
  FOR DELETE TO "authenticated"
  USING ((("bucket_id" = 'media'::"text") AND (EXISTS ( SELECT 1
   FROM "public"."profiles"
  WHERE (("profiles"."id" = "auth"."uid"()) AND ("profiles"."is_admin" = true))))));

DROP POLICY IF EXISTS "Admin listar media" ON "storage"."objects";
CREATE POLICY "Admin listar media" ON "storage"."objects"
  FOR SELECT TO "authenticated"
  USING ((("bucket_id" = 'media'::"text") AND "public"."is_admin"()));

-- 2c. Cron jobs that only run SQL. Jobs that call edge functions
--     (drip-reminder, inactivity-reminder, check-discord-comments) need
--     the project URL and a secret and are set up per installation — see
--     supabase/README.md. Never put secrets directly in a migration.
SELECT "cron"."schedule"('process-campaign-lifecycle', '* * * * *', 'SELECT public.process_campaign_lifecycle()');
SELECT "cron"."schedule"('process-scheduled-blog-posts', '* * * * *', 'SELECT public.process_scheduled_blog_posts()');

-- ── 3. First admin ──────────────────────────────────────────────────────────
-- Makes a registered user an admin. Only service_role/postgres (SQL
-- Editor, `supabase db query`, scripts/make-admin.sh) — never anon or
-- signed-in users, so that nobody can get ahead of the installer and take the admin role.
CREATE OR REPLACE FUNCTION "public"."make_admin"("p_email" "text") RETURNS "uuid"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
DECLARE
  v_id uuid;
BEGIN
  -- Called from within a signed-in session (JWT with sub) ⇒ deny, even for admin:
  -- admin rights are granted via the admin UI, not via this function.
  IF auth.uid() IS NOT NULL THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;

  SELECT id INTO v_id FROM public.profiles WHERE lower(email) = lower(trim(p_email));
  IF v_id IS NULL THEN
    RAISE EXCEPTION 'Ingen profil med e-post %. Registrera kontot på sajten först.', p_email
      USING ERRCODE = 'P0002';
  END IF;

  UPDATE public.profiles SET is_admin = true, role = 'admin' WHERE id = v_id;
  RETURN v_id;
END;
$$;

ALTER FUNCTION "public"."make_admin"("p_email" "text") OWNER TO "postgres";
REVOKE ALL ON FUNCTION "public"."make_admin"("p_email" "text") FROM PUBLIC, "anon", "authenticated";
GRANT ALL ON FUNCTION "public"."make_admin"("p_email" "text") TO "service_role";

-- ── 4. Schema version ───────────────────────────────────────────────────────
INSERT INTO "public"."admin_settings" ("key", "value")
VALUES ('schema_version', '20261121100000')
ON CONFLICT ("key") DO UPDATE SET "value" = EXCLUDED."value", "updated_at" = now();
