import { BLOCKS_VERSION, createBlock, type BlocksDoc } from './parse';
import { slugify } from './paths';

/**
 * Campaign pages: a campaign's block version is a row in `pages` per language
 * with `campaign_id` set. The page is shown at the campaign's usual address
 * (/kampanj/<slug>), not at /sida/<slug>, and only when the campaign is active
 * (the RLS policy `pages_select_published`).
 */

export { campaignPath } from './paths';

/**
 * Slug for the campaign page's row. It is not shown (BlockPage forwards /sida/<slug>
 * on to the campaign) but must be unique per language among all pages.
 */
export function campaignPageSlug(campaignSlug: string, campaignId: string): string {
  const base = slugify(campaignSlug) || campaignId.replace(/[^a-z0-9]/gi, '').slice(0, 8).toLowerCase();
  return `kampanj-${base}`.slice(0, 100).replace(/-+$/, '');
}

/**
 * The campaign page's first block version, in the same order as the usual layout:
 * hero, countdown, coupon, video, body text, offers and freebie. The texts
 * stay on the campaign: the campaign blocks read them, including the video
 * (`campaignVideo`) and the body text (`campaignBody`), so nothing is copied in and
 * can drift apart. All blocks are included even if the campaign lacks e.g. a coupon
 * or video today: the blocks draw nothing until the campaign has one.
 */
export function buildCampaignTemplate(): BlocksDoc {
  return {
    v: BLOCKS_VERSION,
    blocks: ['campaignHero', 'campaignCountdown', 'campaignCoupon', 'campaignVideo', 'campaignBody', 'campaignOffers', 'campaignFreebie']
      .map((type) => createBlock(type)),
  };
}
