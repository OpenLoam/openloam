-- Content in more languages than Swedish and English.
--
-- Swedish stays in the base columns (title …) and English in *_en, exactly as before: nothing is moved,
-- changed or deleted. `translations` holds the other languages:
--   { "de": { "title": "…", "description": "…" }, "fi": { … } }
-- A missing text falls back to English and then to the base column (src/lib/contentTranslations.ts).
--
-- The code works before this migration has been run: the column is only read with select('*') or a retry,
-- and only written when there is something to write.

-- Shape only: an object of language codes, each with an object of texts. Which languages exist is up to the site.
CREATE OR REPLACE FUNCTION public.is_translations(p jsonb) RETURNS boolean
    LANGUAGE sql IMMUTABLE
    SET search_path TO ''
    AS $$
  SELECT CASE WHEN jsonb_typeof(p) IS DISTINCT FROM 'object' THEN false ELSE NOT EXISTS (
    SELECT 1 FROM jsonb_each(p) AS l(code, texts)
    WHERE l.code !~ '^[a-z]{2}$' OR l.code IN ('sv', 'en')
       OR CASE WHEN jsonb_typeof(l.texts) <> 'object' THEN true
               ELSE EXISTS (SELECT 1 FROM jsonb_each(l.texts) AS t(k, v) WHERE jsonb_typeof(t.v) <> 'string') END
  ) END;
$$;
-- Used by the CHECKs below, so everyone who writes a row must be able to run it. It reads no tables.
REVOKE EXECUTE ON FUNCTION public.is_translations(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_translations(jsonb) TO authenticated, service_role;

ALTER TABLE public.campaigns ADD COLUMN IF NOT EXISTS translations jsonb NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE public.campaign_emails ADD COLUMN IF NOT EXISTS translations jsonb NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE public.campaign_items ADD COLUMN IF NOT EXISTS translations jsonb NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE public.services ADD COLUMN IF NOT EXISTS translations jsonb NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE public.service_categories ADD COLUMN IF NOT EXISTS translations jsonb NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE public.events ADD COLUMN IF NOT EXISTS translations jsonb NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE public.blog_tags ADD COLUMN IF NOT EXISTS translations jsonb NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE public.campaigns DROP CONSTRAINT IF EXISTS campaigns_translations_check;
ALTER TABLE public.campaigns ADD CONSTRAINT campaigns_translations_check CHECK (public.is_translations(translations));
ALTER TABLE public.campaign_emails DROP CONSTRAINT IF EXISTS campaign_emails_translations_check;
ALTER TABLE public.campaign_emails ADD CONSTRAINT campaign_emails_translations_check CHECK (public.is_translations(translations));
ALTER TABLE public.campaign_items DROP CONSTRAINT IF EXISTS campaign_items_translations_check;
ALTER TABLE public.campaign_items ADD CONSTRAINT campaign_items_translations_check CHECK (public.is_translations(translations));
ALTER TABLE public.services DROP CONSTRAINT IF EXISTS services_translations_check;
ALTER TABLE public.services ADD CONSTRAINT services_translations_check CHECK (public.is_translations(translations));
ALTER TABLE public.service_categories DROP CONSTRAINT IF EXISTS service_categories_translations_check;
ALTER TABLE public.service_categories ADD CONSTRAINT service_categories_translations_check CHECK (public.is_translations(translations));
ALTER TABLE public.events DROP CONSTRAINT IF EXISTS events_translations_check;
ALTER TABLE public.events ADD CONSTRAINT events_translations_check CHECK (public.is_translations(translations));
ALTER TABLE public.blog_tags DROP CONSTRAINT IF EXISTS blog_tags_translations_check;
ALTER TABLE public.blog_tags ADD CONSTRAINT blog_tags_translations_check CHECK (public.is_translations(translations));

-- campaigns has column privileges (freebie_file_url is hidden): a new readable column needs its own grant.
GRANT SELECT (translations) ON public.campaigns TO anon, authenticated;

-- One more parameter. The old signature is dropped, otherwise a call without it would be ambiguous.
-- Same body and admin guard as before; without p_translations the saved texts are left alone.
DROP FUNCTION IF EXISTS public.upsert_campaign("p_id" "uuid", "p_name" "text", "p_slug" "text", "p_title" "text", "p_title_en" "text", "p_description" "text", "p_description_en" "text", "p_body" "text", "p_body_en" "text", "p_cover_image_url" "text", "p_video_url" "text", "p_coupon_id" "uuid", "p_starts_at" timestamp with time zone, "p_ends_at" timestamp with time zone, "p_status" "text", "p_auto_activate" boolean, "p_freebie_type" "text", "p_freebie_file_url" "text", "p_freebie_course_id" "uuid", "p_freebie_title" "text", "p_freebie_title_en" "text", "p_freebie_description" "text", "p_freebie_description_en" "text", "p_freebie_cover_image_url" "text");
CREATE OR REPLACE FUNCTION "public"."upsert_campaign"("p_id" "uuid" DEFAULT NULL::"uuid", "p_name" "text" DEFAULT NULL::"text", "p_slug" "text" DEFAULT NULL::"text", "p_title" "text" DEFAULT NULL::"text", "p_title_en" "text" DEFAULT NULL::"text", "p_description" "text" DEFAULT NULL::"text", "p_description_en" "text" DEFAULT NULL::"text", "p_body" "text" DEFAULT NULL::"text", "p_body_en" "text" DEFAULT NULL::"text", "p_cover_image_url" "text" DEFAULT NULL::"text", "p_video_url" "text" DEFAULT NULL::"text", "p_coupon_id" "uuid" DEFAULT NULL::"uuid", "p_starts_at" timestamp with time zone DEFAULT NULL::timestamp with time zone, "p_ends_at" timestamp with time zone DEFAULT NULL::timestamp with time zone, "p_status" "text" DEFAULT 'draft'::"text", "p_auto_activate" boolean DEFAULT true, "p_freebie_type" "text" DEFAULT NULL::"text", "p_freebie_file_url" "text" DEFAULT NULL::"text", "p_freebie_course_id" "uuid" DEFAULT NULL::"uuid", "p_freebie_title" "text" DEFAULT NULL::"text", "p_freebie_title_en" "text" DEFAULT NULL::"text", "p_freebie_description" "text" DEFAULT NULL::"text", "p_freebie_description_en" "text" DEFAULT NULL::"text", "p_freebie_cover_image_url" "text" DEFAULT NULL::"text", "p_translations" "jsonb" DEFAULT NULL::"jsonb") RETURNS "uuid"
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
      translations            = COALESCE(p_translations, translations),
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
      freebie_description, freebie_description_en, freebie_cover_image_url, translations
    ) VALUES (
      p_name, p_slug, p_title, p_title_en, p_description, p_description_en,
      p_body, p_body_en, p_cover_image_url, p_video_url, p_coupon_id,
      p_starts_at, p_ends_at, p_status, p_auto_activate,
      p_freebie_type, p_freebie_file_url, p_freebie_course_id,
      p_freebie_title, p_freebie_title_en,
      p_freebie_description, p_freebie_description_en, p_freebie_cover_image_url, COALESCE(p_translations, '{}'::jsonb)
    )
    RETURNING id INTO v_id;
  END IF;
  RETURN v_id;
END;
$$;

REVOKE ALL ON FUNCTION public.upsert_campaign("p_id" "uuid", "p_name" "text", "p_slug" "text", "p_title" "text", "p_title_en" "text", "p_description" "text", "p_description_en" "text", "p_body" "text", "p_body_en" "text", "p_cover_image_url" "text", "p_video_url" "text", "p_coupon_id" "uuid", "p_starts_at" timestamp with time zone, "p_ends_at" timestamp with time zone, "p_status" "text", "p_auto_activate" boolean, "p_freebie_type" "text", "p_freebie_file_url" "text", "p_freebie_course_id" "uuid", "p_freebie_title" "text", "p_freebie_title_en" "text", "p_freebie_description" "text", "p_freebie_description_en" "text", "p_freebie_cover_image_url" "text", "p_translations" "jsonb") FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.upsert_campaign("p_id" "uuid", "p_name" "text", "p_slug" "text", "p_title" "text", "p_title_en" "text", "p_description" "text", "p_description_en" "text", "p_body" "text", "p_body_en" "text", "p_cover_image_url" "text", "p_video_url" "text", "p_coupon_id" "uuid", "p_starts_at" timestamp with time zone, "p_ends_at" timestamp with time zone, "p_status" "text", "p_auto_activate" boolean, "p_freebie_type" "text", "p_freebie_file_url" "text", "p_freebie_course_id" "uuid", "p_freebie_title" "text", "p_freebie_title_en" "text", "p_freebie_description" "text", "p_freebie_description_en" "text", "p_freebie_cover_image_url" "text", "p_translations" "jsonb") TO authenticated, service_role;

-- Same as before plus translations.
CREATE OR REPLACE FUNCTION "public"."sync_campaign_items"("p_campaign_id" "uuid", "p_items" "jsonb") RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = auth.uid() AND is_admin = true) THEN
    RAISE EXCEPTION 'Åtkomst nekad';
  END IF;

  DELETE FROM public.campaign_items WHERE campaign_id = p_campaign_id;

  INSERT INTO public.campaign_items (campaign_id, item_type, item_id, sort_order, custom_label, custom_label_en, translations)
  SELECT
    p_campaign_id,
    (el->>'item_type')::text,
    (el->>'item_id')::uuid,
    COALESCE((el->>'sort_order')::integer, 0),
    el->>'custom_label',
    el->>'custom_label_en',
    COALESCE(NULLIF(el->'translations', 'null'::jsonb), '{}'::jsonb)
  FROM jsonb_array_elements(p_items) AS el;
END;
$$;

CREATE OR REPLACE FUNCTION public.sync_campaign_emails(p_campaign_id uuid, p_emails jsonb) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = auth.uid() AND is_admin = true) THEN
    RAISE EXCEPTION 'Åtkomst nekad';
  END IF;

  DELETE FROM public.campaign_emails
  WHERE campaign_id = p_campaign_id AND status = 'pending'
    AND id NOT IN (SELECT (el->>'id')::uuid FROM jsonb_array_elements(p_emails) AS el WHERE el->>'id' IS NOT NULL);

  UPDATE public.campaign_emails ce SET
    subject = (el->>'subject')::text,
    subject_en = el->>'subject_en',
    html_body = COALESCE(el->>'html_body', ''),
    html_body_en = el->>'html_body_en',
    -- A caller that does not know the field leaves the saved texts alone.
    translations = COALESCE(NULLIF(el->'translations', 'null'::jsonb), ce.translations),
    send_at = (el->>'send_at')::timestamptz,
    recipient_type = COALESCE(el->>'recipient_type', 'all')::text,
    purpose = CASE WHEN el->>'purpose' = 'info' AND COALESCE(el->>'recipient_type', 'all') = 'campaign_leads'
                   THEN 'info' ELSE 'marketing' END
  FROM jsonb_array_elements(p_emails) AS el
  WHERE ce.id = (el->>'id')::uuid AND ce.campaign_id = p_campaign_id AND ce.status = 'pending';

  INSERT INTO public.campaign_emails (campaign_id, subject, subject_en, html_body, html_body_en, send_at, recipient_type, purpose, translations)
  SELECT
    p_campaign_id,
    (el->>'subject')::text,
    el->>'subject_en',
    COALESCE(el->>'html_body', ''),
    el->>'html_body_en',
    (el->>'send_at')::timestamptz,
    COALESCE(el->>'recipient_type', 'all')::text,
    -- 'info' only for leads; everything else (including unknown values) becomes marketing.
    CASE WHEN el->>'purpose' = 'info' AND COALESCE(el->>'recipient_type', 'all') = 'campaign_leads'
         THEN 'info' ELSE 'marketing' END,
    COALESCE(NULLIF(el->'translations', 'null'::jsonb), '{}'::jsonb)
  FROM jsonb_array_elements(p_emails) AS el
  WHERE el->>'id' IS NULL;
END;
$$;

INSERT INTO public.admin_settings (key, value) VALUES ('schema_version', '20261223250000')
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
