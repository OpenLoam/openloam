-- Hide campaigns.freebie_file_url from anon and signed-in users.
--
-- Problem: the policy public_read_active_campaigns lets active campaigns through
-- for anon, and the table had SELECT on all columns. Anyone calling
-- /rest/v1/campaigns?select=freebie_file_url directly got the link to the freebie file
-- without leaving their email (lead capture was bypassed).
--
-- Fix: column privileges. Table-level SELECT is revoked and granted back per
-- column, except freebie_file_url. No frontend code reads the column directly:
--   * admin reads it via get_admin_campaign_detail and writes via upsert_campaign
--     (both SECURITY DEFINER, unaffected),
--   * claim-campaign-freebie and cal-webhook use service_role (unaffected).
-- The RLS policies are unchanged, and the other privileges (INSERT/UPDATE/DELETE)
-- are not touched – RLS stops those as before.
--
-- NOTE: with column privileges `select=*` from anon/authenticated gives error 42501.
-- Always select columns explicitly. A new column that should be readable ⇒ add it to
-- the GRANT list below in a new migration.

REVOKE SELECT ON public.campaigns FROM anon, authenticated;

GRANT SELECT (
  id, name, slug, title, title_en, description, description_en, body, body_en,
  cover_image_url, video_url, coupon_id, starts_at, ends_at, status, auto_activate,
  freebie_type, freebie_course_id, freebie_title, freebie_title_en,
  freebie_description, freebie_description_en, freebie_cover_image_url,
  created_at, updated_at
) ON public.campaigns TO anon, authenticated;

INSERT INTO public.admin_settings (key, value) VALUES ('schema_version', '20261123100000')
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
