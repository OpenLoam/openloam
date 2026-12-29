import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { HelmetProvider } from 'react-helmet-async';
import i18n from '@/i18n';
import { allEnabled, type ModuleId } from '@/modules/settings';
import { isPathEnabled } from '@/modules/registry';

/**
 * The campaign page with a block version. RLS (only published pages for active
 * campaigns) is not tested here but in the database; here we test that the page picks the right
 * version and that the campaign blocks follow the payments and module guards.
 */

// Radix (the checkbox in the freebie form) needs ResizeObserver, which jsdom lacks.
globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver;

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
let mockLanguage: 'sv' | 'en' = 'sv';
vi.mock('@/hooks/useLanguage', () => ({
  useLanguage: () => ({ language: mockLanguage, setLanguage: vi.fn() }),
}));
vi.mock('@/hooks/useSiteSettings', () => ({
  useSiteSettings: () => ({ siteName: 'X', siteUrl: 'https://x.se', ownerName: 'X' }),
}));
vi.mock('@/hooks/useDesignTokens', async () => {
  const { DEFAULT_TOKENS } = await import('@/lib/designTokens');
  return { useDesignTokens: () => ({ tokens: DEFAULT_TOKENS }) };
});
vi.mock('@/components/Navbar', () => ({ Navbar: () => null }));
vi.mock('@/components/Footer', () => ({ Footer: () => null }));
vi.mock('@/components/CountdownTimer', () => ({ CountdownTimer: () => <div>Nedräkningen</div> }));

const CAMPAIGN = {
  id: 'c1', slug: 'k', title: 'Kampanj K', title_en: 'Campaign K', description: 'Beskrivning', description_en: null,
  body: '<p>Vanlig brödtext</p><script>window.pwned = 1</script>', body_en: '<p>English body</p>', cover_image_url: null, video_url: 'https://youtu.be/dQw4w9WgXcQ',
  starts_at: '2026-01-01T00:00:00Z', ends_at: '2099-01-01T00:00:00Z', status: 'active',
  freebie_type: 'pdf', freebie_title: 'Gratis guide', freebie_title_en: null, freebie_description: null,
  freebie_description_en: null, freebie_cover_image_url: null, coupon_id: 'cp',
  coupons: { id: 'cp', code: 'VAR20', discount_type: 'percent', discount_value: 20 },
  campaign_items: [
    { id: 'i1', item_type: 'course', item_id: 'co', sort_order: 1, custom_label: null, custom_label_en: null },
  ],
};
const BLOCKS = { v: 1, blocks: [
  { id: 'h', type: 'campaignHero', props: { title: 'Blockrubrik', subtitle: '' } },
  { id: 't', type: 'text', props: { html: '<p>Blockens text</p>' } },
  { id: 'c', type: 'campaignCoupon', props: {} },
  { id: 'v', type: 'campaignVideo', props: { caption: 'Se filmen' } },
  { id: 'b', type: 'campaignBody', props: {} },
  { id: 'o', type: 'campaignOffers', props: { productsHeading: 'Utvalt', eventsHeading: '', postsHeading: '' } },
  { id: 'f', type: 'campaignFreebie', props: {} },
] };
type PageRow = { id: string; lang: string; status: string; title: string; blocks: unknown; seo_title: null; seo_description: null; og_image_url: null };
const page = (lang: string, status: string): PageRow => ({
  id: `p-${lang}`, lang, status, title: 'Kampanjsida', blocks: BLOCKS, seo_title: null, seo_description: null, og_image_url: null,
});
let mockPages: PageRow[] = [];

const TABLE_DATA: Record<string, unknown> = {
  campaigns: CAMPAIGN,
  courses: { title: 'Kursen K', slug: 'kursen', cover_image_url: null, price_cents: 10000 },
};
vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    from: (table: string) => {
      const chain: Record<string, unknown> = {};
      for (const m of ['select', 'eq']) chain[m] = () => chain;
      chain.maybeSingle = () => Promise.resolve({ data: TABLE_DATA[table] ?? null, error: null });
      chain.filter = () => Promise.resolve({ data: table === 'pages' ? mockPages : [], error: null });
      return chain;
    },
  },
}));

import CampaignPage from './CampaignPage';

function renderPage(url = '/sv/campaign/k') {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <HelmetProvider>
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={[url]}>
          <Routes><Route path="/sv/campaign/:slug" element={<CampaignPage />} /></Routes>
        </MemoryRouter>
      </QueryClientProvider>
    </HelmetProvider>,
  );
}

describe('The campaign page with a block version', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('sv');
    mockEnabled = allEnabled();
    mockLanguage = 'sv';
    mockPages = [];
  });

  it('without a block version the ordinary layout is shown', async () => {
    renderPage();
    expect(await screen.findByRole('heading', { level: 1, name: 'Kampanj K' })).toBeInTheDocument();
    expect(screen.getByText('Vanlig brödtext')).toBeInTheDocument();
    expect(screen.getByText('VAR20')).toBeInTheDocument();
    expect(screen.getByText('Kursen K')).toBeInTheDocument();
  });

  it('a published block version is drawn with the campaign\'s data', async () => {
    mockPages = [page('sv', 'published')];
    renderPage();
    expect(await screen.findByRole('heading', { level: 1, name: 'Blockrubrik' })).toBeInTheDocument();
    expect(screen.getByText('Blockens text')).toBeInTheDocument();
    // The ordinary layout's heading is not drawn (the block hero overrides the title).
    expect(screen.queryByRole('heading', { name: 'Kampanj K' })).toBeNull();
    expect(screen.getByText('VAR20')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Utvalt' })).toBeInTheDocument();
    expect(screen.getByText('Kursen K')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Gratis guide' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^(?!Ladda innehållet)(Hämta|Få|Ladda)/i })).toBeEnabled();
  });

  it('the body text block reads the campaign\'s current body text in the visitor\'s language, sanitized', async () => {
    mockPages = [page('sv', 'published')];
    const { unmount } = renderPage();
    expect(await screen.findByText('Vanlig brödtext')).toBeInTheDocument();
    expect(document.querySelector('main script')).toBeNull();
    unmount();

    mockLanguage = 'en';
    mockPages = [page('en', 'published')];
    renderPage();
    expect(await screen.findByText('English body')).toBeInTheDocument();
    expect(screen.queryByText('Vanlig brödtext')).toBeNull();
  });

  it('the video block shows the campaign\'s current video and is hidden without a video', async () => {
    mockPages = [page('sv', 'published')];
    const { unmount } = renderPage();
    // Click-to-load: the iframe only exists after the visitor has chosen to load it.
    expect(document.querySelector('iframe')).toBeNull();
    fireEvent.click(await screen.findByRole('button', { name: /(Ladda|Load) .*YouTube/ }));
    expect(await screen.findByTitle('Kampanj K')).toHaveAttribute('src', 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ');
    expect(screen.getByText('Se filmen')).toBeInTheDocument();
    unmount();

    TABLE_DATA.campaigns = { ...CAMPAIGN, video_url: null };
    renderPage();
    expect(await screen.findByText('Blockens text')).toBeInTheDocument();
    expect(document.querySelector('iframe')).toBeNull();
    expect(screen.queryByText('Se filmen')).toBeNull();
    TABLE_DATA.campaigns = CAMPAIGN;
  });

  it('a block version in another language is not used', async () => {
    mockPages = [page('en', 'published')];
    renderPage();
    expect(await screen.findByRole('heading', { level: 1, name: 'Kampanj K' })).toBeInTheDocument();
    expect(screen.queryByText('Blockens text')).toBeNull();
  });

  it('a draft is not shown publicly but in the preview, with a marker', async () => {
    mockPages = [page('sv', 'draft')];
    const { unmount } = renderPage();
    expect(await screen.findByRole('heading', { level: 1, name: 'Kampanj K' })).toBeInTheDocument();
    expect(screen.queryByText('Blockens text')).toBeNull();
    unmount();

    renderPage('/sv/campaign/k?preview=1');
    expect(await screen.findByText('Blockens text')).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent(/utkast/i);
  });

  it('payments off: no coupon and no prices, in both versions', async () => {
    mockEnabled = { ...allEnabled(), payments: false };
    const { unmount } = renderPage();
    expect(await screen.findByText('Kursen K')).toBeInTheDocument();
    expect(screen.queryByText('VAR20')).toBeNull();
    expect(screen.queryByText(/100/)).toBeNull();
    unmount();

    mockPages = [page('sv', 'published')];
    renderPage();
    expect(await screen.findByText('Blockens text')).toBeInTheDocument();
    expect(screen.queryByText('VAR20')).toBeNull();
    expect(screen.queryByText(/100/)).toBeNull();
    expect(screen.getByText('Kursen K')).toBeInTheDocument();
  });

  it('a disabled module hides the item in the offers block', async () => {
    mockEnabled = { ...allEnabled(), courses: false };
    mockPages = [page('sv', 'published')];
    renderPage();
    expect(await screen.findByText('Blockens text')).toBeInTheDocument();
    expect(screen.queryByText('Kursen K')).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Utvalt' })).toBeNull();
  });

  it('expired or inactive campaign: the database gives neither campaign nor page', async () => {
    TABLE_DATA.campaigns = null;
    mockPages = [page('sv', 'published')];
    renderPage();
    expect(await screen.findByRole('heading', { name: 'Kampanjen hittades inte' })).toBeInTheDocument();
    expect(screen.queryByText('Blockens text')).toBeNull();
    TABLE_DATA.campaigns = CAMPAIGN;
  });
});
