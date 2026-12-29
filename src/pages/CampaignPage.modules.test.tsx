import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { HelmetProvider } from 'react-helmet-async';
import i18n from '@/i18n';
import { allEnabled, type ModuleId } from '@/modules/settings';
import { isPathEnabled } from '@/modules/registry';

let mockEnabled = allEnabled();
vi.mock('@/hooks/useModules', () => ({
  useModules: () => ({
    enabled: mockEnabled,
    isEnabled: (id: ModuleId) => mockEnabled[id],
    isPathEnabled: (p: string) => isPathEnabled(mockEnabled, p),
    paymentsAllowed: mockEnabled.payments,
    isLoaded: true,
  }),
}));
let mockLanguage = 'sv';
vi.mock('@/hooks/useLanguage', () => ({
  useLanguage: () => ({ language: mockLanguage, setLanguage: vi.fn() }),
}));
vi.mock('@/hooks/useSiteSettings', () => ({
  useSiteSettings: () => ({ siteName: 'X', siteUrl: 'https://x.se', ownerName: 'X' }),
}));
vi.mock('@/components/Navbar', () => ({ Navbar: () => null }));
vi.mock('@/components/Footer', () => ({ Footer: () => null }));
vi.mock('@/components/CountdownTimer', () => ({ CountdownTimer: () => null }));

// Supabase mock: the campaign has one item of each type; other tables give the item's metadata.
const CAMPAIGN = {
  id: 'c1', slug: 'k', title: 'Kampanj K', title_en: null, description: null, description_en: null,
  body: null, body_en: null, cover_image_url: null, video_url: null,
  starts_at: '2026-01-01T00:00:00Z', ends_at: '2099-01-01T00:00:00Z', status: 'active',
  freebie_type: null, freebie_title: null, freebie_title_en: null, freebie_description: null,
  freebie_description_en: null, freebie_cover_image_url: null, coupon_id: null, coupons: null,
  campaign_items: [
    { id: 'i1', item_type: 'course', item_id: 'co', sort_order: 1, custom_label: null, custom_label_en: null },
    { id: 'i2', item_type: 'service', item_id: 'se', sort_order: 2, custom_label: null, custom_label_en: null },
    { id: 'i3', item_type: 'event', item_id: 'ev', sort_order: 3, custom_label: null, custom_label_en: null },
    { id: 'i4', item_type: 'blog_post', item_id: 'bp', sort_order: 4, custom_label: null, custom_label_en: null },
  ],
};
const TABLE_DATA: Record<string, unknown> = {
  campaigns: CAMPAIGN as Record<string, unknown>,
  courses: { title: 'Kursen K', slug: 'kursen', cover_image_url: null, price_cents: 10000 },
  services: { title: 'Tjänsten T', title_en: null, slug: 'tjansten', cover_image_url: null, price_cents: 5000 },
  events: {
    title: 'Träffen T', title_en: null, cover_image_url: null, start_time: '2099-02-01T10:00:00Z',
    location_name: null, location_type: 'online', event_type: null, price_type: 'free',
  },
  blog_posts: { title: 'Inlägget I', slug: 'inlagget', cover_image_url: null },
};
vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    from: (table: string) => {
      const result = { data: TABLE_DATA[table] ?? null, error: null };
      const chain: Record<string, unknown> = {};
      for (const m of ['select', 'eq']) chain[m] = () => chain;
      chain.maybeSingle = () => Promise.resolve(result);
      return chain;
    },
  },
}));

import CampaignPage from './CampaignPage';

function renderPage() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <HelmetProvider>
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/sv/campaign/k']}>
          <Routes><Route path="/sv/campaign/:slug" element={<CampaignPage />} /></Routes>
        </MemoryRouter>
      </QueryClientProvider>
    </HelmetProvider>,
  );
}

const ITEMS = ['Kursen K', 'Tjänsten T', 'Träffen T', 'Inlägget I'];

describe('The campaign page and modules', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('sv');
    mockEnabled = allEnabled();
    TABLE_DATA.campaigns = CAMPAIGN;
  });

  it('shows all items and the Boka plats link when everything is on', async () => {
    renderPage();
    expect(await screen.findByText('Kampanj K')).toBeInTheDocument();
    for (const t of ITEMS) expect(screen.getByText(t)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Boka plats/ })).toHaveAttribute('href', '/sv/community');
  });

  it('shows the texts in the visitor\'s language, with English and then the base text as fallback', async () => {
    mockLanguage = 'de';
    TABLE_DATA.campaigns = { ...CAMPAIGN, title_en: 'Campaign K', translations: { de: { title: 'Kampagne K' } } };
    TABLE_DATA.services = { ...(TABLE_DATA.services as object), translations: { de: { title: 'Dienst T' } } };
    renderPage();
    expect(await screen.findByText('Kampagne K')).toBeInTheDocument();
    expect(screen.getByText('Dienst T')).toBeInTheDocument();
    expect(screen.getByText('Träffen T')).toBeInTheDocument();
    mockLanguage = 'sv';
  });

  it('hides items whose module is off and keeps the rest', async () => {
    mockEnabled = { ...allEnabled(), courses: false, blog: false };
    renderPage();
    expect(await screen.findByText('Kampanj K')).toBeInTheDocument();
    expect(screen.queryByText('Kursen K')).toBeNull();
    expect(screen.queryByText('Inlägget I')).toBeNull();
    expect(screen.getByText('Tjänsten T')).toBeInTheDocument();
    expect(screen.getByText('Träffen T')).toBeInTheDocument();
  });

  it('hides events when events are off', async () => {
    mockEnabled = { ...allEnabled(), events: false, services: false };
    renderPage();
    expect(await screen.findByText('Kampanj K')).toBeInTheDocument();
    expect(screen.queryByText('Träffen T')).toBeNull();
    expect(screen.queryByText('Tjänsten T')).toBeNull();
    expect(screen.getByText('Kursen K')).toBeInTheDocument();
  });

  it('shows the event but not the Boka plats link when community is off', async () => {
    mockEnabled = { ...allEnabled(), community: false };
    renderPage();
    expect(await screen.findByText('Träffen T')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Boka plats/ })).toBeNull();
  });

  describe('the payments module', () => {
    const withCoupon = {
      ...CAMPAIGN,
      coupons: { id: 'cp', code: 'KOD20', discount_type: 'percent', discount_value: 20 },
    };
    const price = /100\s*kr/;

    it('shows coupon, price and coupon in the product link when payments are on', async () => {
      TABLE_DATA.campaigns = withCoupon;
      renderPage();
      expect(await screen.findByText('KOD20')).toBeInTheDocument();
      expect(screen.getAllByText(price).length).toBeGreaterThan(0);
      expect(screen.getByText('Kursen K').closest('a')).toHaveAttribute('href', '/sv/courses/kursen?kupong=KOD20');
    });

    it('hides coupon and price but shows the items when payments are off', async () => {
      TABLE_DATA.campaigns = withCoupon;
      mockEnabled = { ...allEnabled(), payments: false };
      renderPage();
      expect(await screen.findByText('Kursen K')).toBeInTheDocument();
      expect(screen.queryByText('KOD20')).toBeNull();
      expect(screen.queryByText(price)).toBeNull();
      expect(screen.getByText('Kursen K').closest('a')).toHaveAttribute('href', '/sv/courses/kursen');
    });
  });
});
