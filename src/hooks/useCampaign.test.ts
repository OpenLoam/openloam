/**
 * the campaign's events were fetched with a column that does not exist on `events`
 * (`cover_image_url`). PostgREST responded with an error and the event was shown without title,
 * date and place. The mock behaves like PostgREST: an unknown column gives an error.
 */

const COLUMNS: Record<string, string[]> = {
  courses: ['title', 'slug', 'cover_image_url', 'price_cents'],
  services: ['title', 'title_en', 'slug', 'cover_image_url', 'price_cents'],
  events: ['title', 'title_en', 'start_time', 'location_name', 'location_type', 'event_type', 'price_type'],
  blog_posts: ['title', 'slug', 'cover_image_url'],
};
const ROWS: Record<string, Record<string, unknown>> = {
  courses: { title: 'Kursen', slug: 'kursen', cover_image_url: null, price_cents: 100 },
  services: { title: 'Tjänsten', title_en: null, slug: 'tjansten', cover_image_url: null, price_cents: 50 },
  events: {
    title: 'Träffen', title_en: 'The meetup', start_time: '2099-02-01T10:00:00Z', location_name: null,
    location_type: 'online', event_type: 'meetup', price_type: 'free',
  },
  blog_posts: { title: 'Inlägget', slug: 'inlagget', cover_image_url: null },
};
const CAMPAIGN = {
  id: 'c1', slug: 'k', title: 'K', coupons: null,
  campaign_items: [
    { id: 'i1', item_type: 'event', item_id: 'e1', sort_order: 1, custom_label: null, custom_label_en: null },
    { id: 'i2', item_type: 'course', item_id: 'c1', sort_order: 2, custom_label: null, custom_label_en: null },
  ],
};

vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    from: (table: string) => {
      let columns = '';
      const chain: Record<string, unknown> = {};
      chain.select = (c: string) => { columns = c; return chain; };
      chain.eq = () => chain;
      chain.maybeSingle = () => {
        if (table === 'campaigns') return Promise.resolve({ data: CAMPAIGN, error: null });
        const unknown = columns.split(',').map((c) => c.trim()).filter((c) => !COLUMNS[table]?.includes(c));
        return Promise.resolve(unknown.length
          ? { data: null, error: { code: '42703', message: `column ${table}.${unknown[0]} does not exist` } }
          : { data: ROWS[table], error: null });
      };
      return chain;
    },
  },
}));

import { fetchCampaign } from './useCampaign';

describe('fetchCampaign', () => {
  it('fetches the event\'s title, time and place (only columns that exist)', async () => {
    const campaign = await fetchCampaign({ slug: 'k' }, false);
    const event = campaign!.items.find((i) => i.item_type === 'event')!;
    expect(event).toMatchObject({
      title: 'Träffen', title_en: 'The meetup', start_time: '2099-02-01T10:00:00Z',
      location_type: 'online', price_type: 'free', cover_image_url: null,
    });
    expect(campaign!.items.find((i) => i.item_type === 'course')?.title).toBe('Kursen');
  });
});
