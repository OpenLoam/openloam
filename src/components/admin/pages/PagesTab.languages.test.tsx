import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import i18n from '@/i18n';
import { DEFAULT_TOKENS } from '@/lib/designTokens';

let enabled = ['es', 'sv', 'en'];
let defaultLanguage = 'en';
vi.mock('@/hooks/useLanguages', () => ({ useLanguages: () => ({ enabled, isLoaded: true, isSettled: true }) }));
vi.mock('@/hooks/useDefaultLanguage', () => ({ useDefaultLanguage: () => ({ defaultLanguage, isLoaded: true, isSettled: true }) }));
vi.mock('@/hooks/useDesignTokens', () => ({ useDesignTokens: () => ({ tokens: DEFAULT_TOKENS, isLoaded: true }) }));
vi.mock('@/hooks/useModules', () => ({ useModules: () => ({ isEnabled: () => true, isPathEnabled: () => true, paymentsAllowed: true }) }));
vi.mock('@/hooks/useCampaign', () => ({ useCampaign: () => ({ data: null, isError: false }) }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'a' }, isAdmin: true, loading: false }) }));
vi.mock('@/components/MediaLibrary', () => ({ MediaLibrary: () => null }));

type Row = Record<string, unknown>;
let pages: Row[] = [];
const writes: { kind: string; row: Row }[] = [];
vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    from: (table: string) => {
      const chain: Record<string, unknown> = {};
      let id: unknown = null;
      for (const m of ['select', 'order', 'in', 'is', 'not', 'range', 'filter']) chain[m] = () => chain;
      chain.eq = (column: string, value: unknown) => { if (column === 'id') id = value; return chain; };
      chain.insert = (row: Row) => { writes.push({ kind: 'insert', row }); id = 'new'; pages.push({ id, updated_at: '2026-12-01T00:00:00Z', ...row }); return chain; };
      chain.update = (row: Row) => { writes.push({ kind: 'update', row }); return chain; };
      chain.single = async () => ({ data: structuredClone(pages.find((p) => p.id === id)) ?? null, error: null });
      chain.maybeSingle = async () => ({ data: null, error: null });
      chain.then = (ok: (v: unknown) => unknown) => Promise.resolve({ data: table === 'pages' ? pages : [], error: null }).then(ok);
      return chain;
    },
  },
}));

import { PagesTab } from './PagesTab';

const row = (over: Row): Row => ({
  id: 'p', title: 'Page', slug: 'page', lang: 'en', status: 'draft', system_key: null, campaign_id: null, seo_title: null,
  seo_description: null, og_image_url: null, updated_at: '2026-12-01T00:00:00Z', blocks: { v: 2, blocks: [] }, ...over,
});
const open = () => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <MemoryRouter><PagesTab /></MemoryRouter>
  </QueryClientProvider>,
);
const about = async () => within((await screen.findByText('About', { selector: 'span' })).closest('li')!);

describe('pages in every language of the site', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('en');
    enabled = ['es', 'sv', 'en'];
    defaultLanguage = 'en';
    pages = [];
    writes.length = 0;
  });

  it('offers a built-in page in each language, and builds it with that language\'s texts', async () => {
    open();
    const item = await about();
    for (const code of ['ES', 'SV', 'EN']) expect(item.getByRole('button', { name: new RegExp(`\\(${code}\\)`) })).toBeInTheDocument();
    fireEvent.click(item.getByRole('button', { name: /\(ES\)/ }));
    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0].row).toMatchObject({ lang: 'es', system_key: 'om', status: 'draft' });
    expect(JSON.stringify(writes[0].row.blocks)).toContain('/es/contact');
  });

  it('shows only the languages the site offers, but keeps a version whose language is off', async () => {
    enabled = ['en'];
    pages = [row({ id: 'fr', lang: 'fr', system_key: 'om', slug: 'system-om' })];
    open();
    const item = await about();
    expect(item.getByText('FR')).toBeInTheDocument();
    expect(item.getByText('EN')).toBeInTheDocument();
    expect(item.queryByText('SV')).toBeNull();
  });

  it('links an own page to its own language', async () => {
    pages = [row({ lang: 'es', title: 'Hola', slug: 'hola' })];
    open();
    expect(await screen.findByRole('link', { name: /Hola/ })).toHaveAttribute('href', '/es/page/hola');
  });

  it('keeps the language when a page is opened and saved', async () => {
    pages = [row({ lang: 'es', title: 'Hola', slug: 'hola' })];
    open();
    fireEvent.click(await screen.findByRole('button', { name: /Edit Hola/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Page settings' }));
    fireEvent.change(await screen.findByDisplayValue('Hola'), { target: { value: 'Hola 2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save draft' }));
    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0]).toMatchObject({ kind: 'update', row: { lang: 'es', title: 'Hola 2' } });
  });

  it('starts a new page in the default language, without unsaved changes', async () => {
    defaultLanguage = 'es';
    open();
    fireEvent.click(await screen.findByRole('button', { name: /New page/ }));
    expect(await screen.findByRole('combobox', { name: 'Language' })).toHaveTextContent('Español');
    expect(screen.queryByText('Unsaved changes')).toBeNull();
  });
});
