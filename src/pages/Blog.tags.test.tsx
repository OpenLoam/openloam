import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { HelmetProvider } from 'react-helmet-async';
import { MemoryRouter, useLocation } from 'react-router-dom';

let language = 'en';
vi.mock('@/hooks/useLanguage', () => ({ useLanguage: () => ({ language }) }));
vi.mock('@/hooks/useSiteSettings', () => ({ useSiteSettings: () => ({ siteUrl: 'https://example.org' }) }));
vi.mock('@/components/Navbar', () => ({ Navbar: () => null }));
vi.mock('@/components/Footer', () => ({ Footer: () => null }));
vi.mock('@/components/PageHero', () => ({ PageHero: () => null }));
vi.mock('@/components/SystemPage', () => ({ SystemPage: ({ native }: { native: React.ReactNode }) => native }));

let tables: Record<string, unknown[]> = {};
vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    from: (table: string) => {
      const chain: Record<string, unknown> = {};
      for (const m of ['select', 'eq', 'order']) chain[m] = () => chain;
      chain.then = (ok: (v: unknown) => unknown) => Promise.resolve({ data: tables[table] ?? [], error: null }).then(ok);
      return chain;
    },
  },
}));

import Blog from './Blog';

const TAGS = [
  { id: 't1', name: 'Zen', name_en: null, slug: 'zen', lang: null },
  { id: 't2', name: 'Svenska', name_en: null, slug: 'svenska', lang: 'sv' },
  { id: 't3', name: 'Travel', name_en: null, slug: 'travel', lang: 'en' },
  { id: 't4', name: 'Unused', name_en: null, slug: 'unused', lang: null },
];
const post = (title: string, lang: string, slugs: string[]) => ({
  id: title, title, slug: title.toLowerCase(), lang, excerpt: null, published_at: null, discord_url: null, video_url: null, cover_image_url: null,
  blog_post_tags: TAGS.filter((t) => slugs.includes(t.slug)).map((t) => ({ tag_id: t.id, blog_tags: t })),
});

const Address = () => <output data-testid="address">{useLocation().search}</output>;
const renderAt = (path: string) => render(
  <HelmetProvider>
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[path]}><Blog /><Address /></MemoryRouter>
    </QueryClientProvider>
  </HelmetProvider>,
);
const filterTags = () => screen.queryAllByRole('button').slice(1).map((b) => b.textContent);
const titles = () => screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent);

describe('Blog tag filter', () => {
  beforeEach(() => {
    language = 'en';
    tables = {
      blog_tags: TAGS,
      blog_posts: [post('One', 'en', ['zen', 'travel']), post('Two', 'en', []), post('Ett', 'sv', ['zen', 'svenska'])],
    };
  });

  it('shows only used tags in the language, and puts the choice in the address', async () => {
    renderAt('/en/blog');
    fireEvent.click(await screen.findByRole('button', { name: 'Travel' }));
    expect(filterTags()).toEqual(['Zen', 'Travel']);
    expect(titles()).toEqual(['One']);
    expect(screen.getByTestId('address')).toHaveTextContent('?tag=travel');
    fireEvent.click(screen.getAllByRole('button')[0]);
    expect(titles()).toEqual(['One', 'Two']);
    expect(screen.getByTestId('address')).toBeEmptyDOMElement();
  });

  it('a link to a tag in another language works', async () => {
    renderAt('/en/blog?tag=svenska');
    await screen.findByRole('button', { name: 'Svenska' });
    expect(titles()).toEqual(['Ett']);
    // The canonical address is the blog's, without the filter.
    await waitFor(() => expect(document.querySelector('link[rel="canonical"]')?.getAttribute('href')).toBe('https://example.org/en/blog'));
  });

  it('a tag that does not exist is ignored', async () => {
    renderAt('/en/blog?tag=gone');
    await screen.findByRole('button', { name: 'Zen' });
    expect(titles()).toEqual(['One', 'Two']);
  });

  it('a list that falls back to English has the English tags', async () => {
    language = 'fi';
    renderAt('/en/blog');
    await screen.findByRole('button', { name: 'Travel' });
    expect(filterTags()).toEqual(['Zen', 'Travel']);
  });

  it('works before the column exists', async () => {
    tables.blog_tags = TAGS.map(({ lang: _lang, ...t }) => t);
    renderAt('/en/blog');
    await screen.findByRole('button', { name: 'Zen' });
    expect(filterTags()).toEqual(['Zen', 'Travel']);
  });
});
