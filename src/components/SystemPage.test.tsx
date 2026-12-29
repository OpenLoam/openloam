import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { HelmetProvider } from 'react-helmet-async';
import type { SystemPageRow } from '@/hooks/useSystemPage';
import i18n from '@/i18n';

let mockPage: SystemPageRow | null = null;
let mockLoading = false;
vi.mock('@/hooks/useSystemPage', () => ({ useSystemPage: () => ({ page: mockPage, isLoading: mockLoading }) }));
vi.mock('@/hooks/useLanguage', () => ({ useLanguage: () => ({ language: 'sv' }) }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: {} }));
vi.mock('@/hooks/useModules', () => ({ useModules: () => ({ isEnabled: () => true, paymentsAllowed: true }) }));
vi.mock('@/hooks/useDesignTokens', async () => {
  const { DEFAULT_TOKENS } = await import('@/lib/designTokens');
  return { useDesignTokens: () => ({ tokens: DEFAULT_TOKENS }) };
});

import { SystemPage } from './SystemPage';

const row = (blocks: unknown[], status = 'published'): SystemPageRow => ({
  id: '1', slug: 'system-kontakt', lang: 'sv', status, title: 'Kontakt',
  seo_title: null, seo_description: null, og_image_url: null, system_key: 'kontakt', blocks: { v: 1, blocks },
});

const renderPage = () => render(
  <HelmetProvider>
    <MemoryRouter>
      <SystemPage systemKey="kontakt" legacy={<p>Gamla sidan</p>} native={<p>Formuläret</p>} />
    </MemoryRouter>
  </HelmetProvider>,
);

describe('SystemPage', () => {
  beforeEach(async () => { mockPage = null; mockLoading = false; await i18n.changeLanguage('sv'); });

  it('without a block version the built-in look is shown', () => {
    renderPage();
    expect(screen.getByText('Gamla sidan')).toBeInTheDocument();
    expect(screen.queryByText('Formuläret')).toBeNull();
  });

  it('shows nothing of the page while it loads (no jump between the versions)', () => {
    mockLoading = true;
    renderPage();
    expect(screen.queryByText('Gamla sidan')).toBeNull();
  });

  it('with a block version: the blocks and the page\'s own content where pageContent is placed', () => {
    mockPage = row([
      { id: 'h', type: 'hero', props: { title: 'Hör av dig' } },
      { id: 'c', type: 'pageContent', props: {} },
    ]);
    renderPage();
    expect(screen.getByRole('heading', { level: 1, name: 'Hör av dig' })).toBeInTheDocument();
    expect(screen.getByText('Formuläret')).toBeInTheDocument();
    expect(screen.queryByText('Gamla sidan')).toBeNull();
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('drafts (only admin sees them) are marked, and hidden h1 when the page does not start with a hero', () => {
    mockPage = row([{ id: 't', type: 'text', props: { html: '<p>Text</p>' } }], 'draft');
    renderPage();
    expect(screen.getByRole('status')).toHaveTextContent('Utkast');
    expect(screen.getByRole('heading', { level: 1, name: 'Kontakt' })).toHaveClass('sr-only');
  });
});
