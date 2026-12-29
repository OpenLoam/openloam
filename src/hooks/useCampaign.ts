import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { withTranslations, type Translations } from '@/lib/contentTranslations';

// ─── Types ──────────────────────────────────────────────────────────────────

export type CampaignItem = {
  id: string;
  item_type: 'course' | 'service' | 'event' | 'blog_post';
  item_id: string;
  sort_order: number;
  custom_label: string | null;
  custom_label_en: string | null;
  /** The label's translations with the linked item's title, both under their own field names. */
  translations?: Translations;
  title: string | null;
  title_en: string | null;
  slug: string | null;
  cover_image_url: string | null;
  price_cents: number | null;
  // Event-specific fields
  start_time: string | null;
  location_name: string | null;
  location_type: string | null;
  event_type: string | null;
  price_type: string | null;
};

export type Coupon = {
  id: string;
  code: string;
  discount_type: 'percent' | 'fixed_amount';
  discount_value: number;
} | null;

export type Campaign = {
  id: string;
  slug: string;
  title: string;
  title_en: string | null;
  description: string | null;
  description_en: string | null;
  body: string | null;
  body_en: string | null;
  cover_image_url: string | null;
  video_url: string | null;
  starts_at: string;
  ends_at: string;
  status: string;
  freebie_type: 'pdf' | 'course' | null;
  freebie_title: string | null;
  freebie_title_en: string | null;
  freebie_description: string | null;
  freebie_description_en: string | null;
  freebie_cover_image_url: string | null;
  translations?: Translations;
  items: CampaignItem[];
  coupon: Coupon;
};

/** The campaign page (the block version) for a language. */
export type CampaignPageRow = {
  id: string;
  lang: string;
  status: string;
  title: string;
  seo_title: string | null;
  seo_description: string | null;
  og_image_url: string | null;
  blocks: unknown;
};

type LinkedTitles = Pick<CampaignItem, 'title' | 'title_en' | 'translations'>;

/** Adds the linked item's translated titles to the translations of the label. */
function withTitles(labels: Translations, item: Translations | null | undefined): Translations {
  const out = { ...labels };
  for (const [lang, texts] of Object.entries(item ?? {})) out[lang] = { ...out[lang], title: texts.title ?? '' };
  return out;
}

// ─── Fetching ───────────────────────────────────────────────────────────────

/**
 * The campaign with the items' metadata (title, slug, price, the event's fields).
 * `preview` (admin): regardless of status, admin RLS lets it through. Otherwise only
 * `status = 'active'`, like the public RLS policy.
 */
export async function fetchCampaign(by: { slug: string } | { id: string }, preview: boolean): Promise<Campaign | null> {
  const { data: raw, error: rawErr } = await withTranslations<Omit<Campaign, 'items' | 'coupon'> & { campaign_items: unknown; coupons: Coupon }>((column) => {
    const base = supabase
    .from('campaigns')
    .select(`
      id, slug, title, title_en, description, description_en, body, body_en,
      cover_image_url, video_url, starts_at, ends_at, status,
      freebie_type, freebie_title, freebie_title_en,
      freebie_description, freebie_description_en, freebie_cover_image_url${column},
      coupon_id,
      coupons ( id, code, discount_type, discount_value ),
      campaign_items (
        id, item_type, item_id, sort_order, custom_label, custom_label_en${column}
      )
    `);
    const q = 'slug' in by ? base.eq('slug', by.slug) : base.eq('id', by.id);
    if (!preview) q.eq('status', 'active');
    return q.maybeSingle();
  });
  if (rawErr) throw rawErr;
  if (!raw) return null;

  const items = (raw.campaign_items ?? []) as {
    id: string; item_type: string; item_id: string;
    sort_order: number; custom_label: string | null; custom_label_en: string | null; translations?: Translations;
  }[];

  const enrichedItems: CampaignItem[] = await Promise.all(
    items.map(async (item) => {
      let title = null, title_en = null, slug_val = null, cover = null, price = null;
      let translations = item.translations ?? {};
      let start_time = null, location_name = null, location_type = null,
          event_type = null, price_type = null;
      if (item.item_type === 'course') {
        const { data: r } = await supabase.from('courses').select('title, slug, cover_image_url, price_cents').eq('id', item.item_id).maybeSingle();
        if (r) { title = r.title; slug_val = r.slug; cover = r.cover_image_url; price = r.price_cents; }
      } else if (item.item_type === 'service') {
        const { data: r } = await withTranslations<LinkedTitles & Pick<CampaignItem, 'slug' | 'cover_image_url' | 'price_cents'>>((column) => supabase.from('services').select(`title, title_en, slug, cover_image_url, price_cents${column}`).eq('id', item.item_id).maybeSingle());
        if (r) { translations = withTitles(translations, r.translations); title = r.title; title_en = r.title_en; slug_val = r.slug; cover = r.cover_image_url; price = r.price_cents; }
      } else if (item.item_type === 'event') {
        // Events have no image column: asking for one gave an error and an empty event.
        const { data: r } = await withTranslations<LinkedTitles & Pick<CampaignItem, 'start_time' | 'location_name' | 'location_type' | 'event_type' | 'price_type'>>((column) => supabase.from('events').select(`title, title_en, start_time, location_name, location_type, event_type, price_type${column}`).eq('id', item.item_id).maybeSingle());
        if (r) {
          translations = withTitles(translations, r.translations);
          title = r.title; title_en = r.title_en;
          start_time = r.start_time; location_name = r.location_name;
          location_type = r.location_type;
          event_type = r.event_type; price_type = r.price_type;
        }
      } else if (item.item_type === 'blog_post') {
        const { data: r } = await supabase.from('blog_posts').select('title, slug, cover_image_url').eq('id', item.item_id).maybeSingle();
        if (r) { title = r.title; slug_val = r.slug; cover = r.cover_image_url; }
      }
      return {
        id: item.id, item_type: item.item_type as CampaignItem['item_type'],
        item_id: item.item_id, sort_order: item.sort_order,
        custom_label: item.custom_label, custom_label_en: item.custom_label_en,
        translations, title, title_en, slug: slug_val, cover_image_url: cover, price_cents: price,
        start_time, location_name, location_type, event_type, price_type,
      };
    }),
  );

  return {
    ...raw,
    items: enrichedItems.sort((a, b) => a.sort_order - b.sort_order),
    coupon: raw.coupons as Coupon,
  } as Campaign;
}

/**
 * The campaign's block pages (all languages that RLS lets through). Public: only
 * published pages for an active campaign; admin also gets drafts. An error (e.g.
 * the migration has not been run) gives an empty list ⇒ the campaign shows its usual
 * layout.
 */
export async function fetchCampaignPages(campaignId: string): Promise<CampaignPageRow[]> {
  try {
    const { data, error } = await supabase
      .from('pages')
      .select('id, lang, status, title, seo_title, seo_description, og_image_url, blocks')
      // filter() instead of eq(): campaign_id is missing from the generated types.
      .filter('campaign_id', 'eq', campaignId);
    if (error) {
      console.warn('Could not read the campaign page, showing the ordinary layout:', error.message);
      return [];
    }
    return Array.isArray(data) ? (data as CampaignPageRow[]) : [];
  } catch (err) {
    console.warn('Could not read the campaign page, showing the ordinary layout:', err);
    return [];
  }
}

export function useCampaign(by: { slug: string } | { id: string } | null, preview: boolean) {
  const key = by ? ('slug' in by ? `slug:${by.slug}` : `id:${by.id}`) : null;
  return useQuery<Campaign | null>({
    queryKey: ['public-campaign', key, preview],
    queryFn: () => (by ? fetchCampaign(by, preview) : Promise.resolve(null)),
    enabled: !!by,
  });
}

export function useCampaignPages(campaignId: string | null | undefined) {
  return useQuery<CampaignPageRow[]>({
    queryKey: ['campaign-pages', campaignId],
    queryFn: () => fetchCampaignPages(campaignId!),
    enabled: !!campaignId,
    staleTime: 60 * 1000,
  });
}
