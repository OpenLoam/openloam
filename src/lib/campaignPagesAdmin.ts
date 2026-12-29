import { supabase } from '@/integrations/supabase/client';
import type { Json } from '@/integrations/supabase/types';
import { sanitizeBlocksDoc } from '@/lib/blocks/parse';
import { duplicateBlocks } from '@/lib/blocks/duplicate';
import { campaignPageSlug } from '@/lib/blocks/campaignPages';

/** Query key for the campaign pages in Admin → Kampanjer. */
export const CAMPAIGN_PAGES_ADMIN_KEY = 'admin-campaign-pages';

/** Error meaning that the migration for campaign pages (campaign_id) has not been run. */
export const isMissingColumn = (e: { code?: string }) => e.code === '42703' || e.code === 'PGRST204';

/**
 * Copies the campaign's block pages to a new campaign (Duplicate campaign) as
 * drafts with new block ids. Returns an error message or null.
 */
export async function duplicateCampaignPages(fromCampaignId: string, to: { id: string; slug: string }): Promise<string | null> {
  const { data, error } = await supabase
    .from('pages')
    .select('lang, title, seo_title, seo_description, og_image_url, blocks')
    .filter('campaign_id', 'eq', fromCampaignId);
  if (error) return isMissingColumn(error) ? null : error.message; // no migration ⇒ no pages to copy
  if (!data?.length) return null;
  const { error: insertError } = await supabase.from('pages').insert(data.map((p) => ({
    slug: campaignPageSlug(to.slug, to.id),
    lang: p.lang,
    status: 'draft',
    title: p.title,
    seo_title: p.seo_title,
    seo_description: p.seo_description,
    og_image_url: p.og_image_url,
    campaign_id: to.id,
    blocks: sanitizeBlocksDoc(duplicateBlocks(p.blocks)) as unknown as Json,
  })));
  return insertError ? insertError.message : null;
}
