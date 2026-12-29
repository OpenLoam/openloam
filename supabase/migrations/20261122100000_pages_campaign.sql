-- Campaign pages as block pages: a campaign can get a block version of its page
-- (one row in `pages` per language), edited in the same editor as other pages and
-- shown at /kampanj/<slug>. The campaign keeps its data (status, dates, coupon,
-- items, freebie, leads, emails); only the page layout becomes blocks.
--
-- Security (decision in #72): a campaign page must not be readable via REST with
-- the anon key until the campaign is active. Therefore the public
-- read policy on `pages` is replaced:
--   * campaign_id IS NULL (custom pages and system pages): unchanged, published
--     rows readable by everyone.
--   * campaign pages: published AND the campaign active (status = 'active') and not
--     expired (ends_at >= now()). The same condition the campaign itself has towards anon
--     (policy public_read_active_campaigns), plus the end date so that a campaign
--     the cron job has not yet ended does not show its block version.
-- The subquery runs with the caller's RLS on `campaigns` (anon only sees active
-- campaigns), without SECURITY DEFINER. The admin policies (pages_select_admin etc.)
-- do not change, so admin sees and writes everything as before. GRANTs do not change.

ALTER TABLE public.pages
  ADD COLUMN IF NOT EXISTS campaign_id uuid REFERENCES public.campaigns (id) ON DELETE CASCADE;

-- A page is either a system page, a campaign page or a custom page.
ALTER TABLE public.pages DROP CONSTRAINT IF EXISTS pages_system_or_campaign_check;
ALTER TABLE public.pages
  ADD CONSTRAINT pages_system_or_campaign_check
  CHECK (system_key IS NULL OR campaign_id IS NULL);

-- At most one campaign page per campaign and language. The index is also used by the policy
-- and by the campaign page's query (WHERE campaign_id = …).
CREATE UNIQUE INDEX IF NOT EXISTS pages_campaign_lang_idx
  ON public.pages (campaign_id, lang)
  WHERE campaign_id IS NOT NULL;

COMMENT ON COLUMN public.pages.campaign_id IS
  'Kampanjsida (#72): kampanjen vars sida raden är, eller NULL. Unik per språk. Publikt läsbar bara när kampanjen är aktiv.';

DROP POLICY IF EXISTS pages_select_published ON public.pages;
CREATE POLICY pages_select_published ON public.pages
  FOR SELECT TO anon, authenticated
  USING (
    status = 'published'
    AND (
      campaign_id IS NULL
      OR EXISTS (
        SELECT 1 FROM public.campaigns c
        WHERE c.id = pages.campaign_id
          AND c.status = 'active'
          AND c.ends_at >= now()
      )
    )
  );

INSERT INTO public.admin_settings (key, value) VALUES ('schema_version', '20261122100000')
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
