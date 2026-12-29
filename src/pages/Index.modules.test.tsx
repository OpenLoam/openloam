import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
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
vi.mock('@/hooks/useLanguage', () => ({
  useLanguage: () => ({ language: 'sv', setLanguage: vi.fn() }),
}));
vi.mock('@/hooks/useSiteSettings', () => ({
  useSiteSettings: () => ({ siteName: 'X', siteTagline: '', siteUrl: 'https://x.se', ownerName: 'X' }),
}));
vi.mock('@/hooks/useDesignTokens', async () => {
  const { DEFAULT_TOKENS } = await import('@/lib/designTokens');
  return { useDesignTokens: () => ({ tokens: DEFAULT_TOKENS, isLoaded: true }) };
});
// No block version of the page ⇒ the built-in look (tested separately in SystemPage.test.tsx).
vi.mock('@/hooks/useSystemPage', () => ({ useSystemPage: () => ({ page: null, isLoading: false }), SYSTEM_PAGES_QUERY_KEY: 'system-pages' }));
vi.mock('@/components/Navbar', () => ({ Navbar: () => null }));
vi.mock('@/components/Footer', () => ({ Footer: () => null }));

// Supabase mock: every table gives the same response regardless of filter. The chain is "thenable".
const queried: string[] = [];
const TABLE_DATA: Record<string, { data: unknown; count?: number }> = {
  site_content: { data: [] },
  blog_posts: { data: [{ title: 'Inlägg A', slug: 'a', excerpt: '', published_at: null, lang: 'sv', blog_post_tags: [] }] },
  services: { data: [{ title: 'Tjänst A', slug: 'ta', description: '', price_cents: 50000, currency: 'SEK', service_categories: null }] },
  courses: { data: null, count: 1 },
  campaigns: { data: { title: 'Kampanj A', title_en: null, slug: 'k', description: null, description_en: null } },
};
vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    from: (table: string) => {
      queried.push(table);
      const result = { error: null, ...(TABLE_DATA[table] ?? { data: [] }) };
      const chain: Record<string, unknown> = {};
      for (const m of ['select', 'eq', 'gte', 'order', 'limit']) chain[m] = () => chain;
      chain.maybeSingle = () => Promise.resolve(result);
      chain.then = (res: (v: unknown) => unknown) => Promise.resolve(result).then(res);
      return chain;
    },
  },
}));

import Index from './Index';

function renderIndex() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <HelmetProvider>
      <QueryClientProvider client={qc}>
        <MemoryRouter><Index /></MemoryRouter>
      </QueryClientProvider>
    </HelmetProvider>,
  );
}

describe('The start page and modules', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('sv');
    mockEnabled = allEnabled();
    queried.length = 0;
  });

  it('shows blog, services, courses, campaign and community when everything is on', async () => {
    renderIndex();
    expect(await screen.findByText('Inlägg A')).toBeInTheDocument();
    expect(await screen.findByText('Tjänst A')).toBeInTheDocument();
    expect(await screen.findByText('Kampanj A')).toBeInTheDocument();
    expect(await screen.findByRole('link', { name: /Se alla kurser/ })).toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: /Gemenskap/ }).length).toBeGreaterThan(0);
  });

  it('still shows the saved text under the blog heading, which admin no longer edits', async () => {
    const before = TABLE_DATA.site_content;
    TABLE_DATA.site_content = { data: { value: 'Sparad bloggtext' } };
    try {
      renderIndex();
      expect(await screen.findByText('Sparad bloggtext')).toBeInTheDocument();
    } finally {
      TABLE_DATA.site_content = before;
    }
  });

  it('hides sections, buttons and links for disabled modules and does not fetch their data', async () => {
    mockEnabled = { ...allEnabled(), blog: false, services: false, courses: false, campaigns: false, community: false };
    renderIndex();
    // Wait until the start page's own content has loaded.
    await waitFor(() => expect(queried).toContain('site_content'));
    await new Promise((r) => setTimeout(r, 0));
    for (const text of ['Inlägg A', 'Tjänst A', 'Kampanj A']) expect(screen.queryByText(text)).toBeNull();
    for (const name of [/Se alla kurser/, /Gemenskap/, /Tjänster/, /Kurser/, /Se alla inlägg/]) {
      expect(screen.queryByRole('link', { name })).toBeNull();
    }
    for (const table of ['blog_posts', 'services', 'courses', 'campaigns']) expect(queried).not.toContain(table);
  });

  it('shows the service\'s price only when the payments module is on', async () => {
    renderIndex();
    expect(await screen.findByText('Tjänst A')).toBeInTheDocument();
    expect(screen.getByText(/500\s*SEK/)).toBeInTheDocument();
  });

  it('hides the service\'s price but shows the service when the payments module is off', async () => {
    mockEnabled = { ...allEnabled(), payments: false };
    renderIndex();
    expect(await screen.findByText('Tjänst A')).toBeInTheDocument();
    expect(screen.queryByText(/500\s*SEK/)).toBeNull();
  });
});
