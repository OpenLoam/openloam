import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { HelmetProvider } from 'react-helmet-async';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import Blog from '@/pages/Blog';
import BlogPost from '@/pages/BlogPost';

// A post has one address, in its own language: the page, RSS, the version for link previews and the sitemap must
// name the same one, whatever language the visitor reads in. The list has one per language.

const POST = {
  id: 'p', slug: 'hello', title: 'Hello', body: '<p>Text</p>', excerpt: 'About', lang: 'sv', is_published: true,
  published_at: '2026-12-01T10:00:00+00:00', created_at: '2026-12-01T10:00:00+00:00', updated_at: '2026-12-01T10:00:00+00:00',
  cover_image_url: null, video_url: null, discord_url: null, blog_post_tags: [],
};
let settings: { key: string; value: string }[] = [];
const { client } = vi.hoisted(() => ({ client: { from: (_table: string): unknown => undefined, rpc: (_name: string): unknown => undefined } }));
client.from = (table) => {
  const rows = table === 'blog_posts' ? [POST] : table === 'admin_settings' ? settings : [];
  const chain: Record<string, unknown> = {};
  for (const m of ['select', 'eq', 'in', 'gte', 'order', 'limit', 'range']) chain[m] = () => chain;
  // The neighbouring posts (lt/gt on the date): none.
  for (const m of ['lt', 'gt']) chain[m] = () => ({ ...chain, maybeSingle: async () => ({ data: null, error: null }) });
  for (const m of ['single', 'maybeSingle']) chain[m] = async () => ({ data: rows[0] ?? null, error: null });
  chain.then = (ok: (v: unknown) => unknown) => Promise.resolve({ data: rows, count: rows.length, error: null }).then(ok);
  return chain;
};
client.rpc = () => client.from('none');
vi.mock('@supabase/supabase-js', () => ({ createClient: () => client }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: client }));

let language = 'sv';
const offered = { enabled: ['sv', 'en'], isLoaded: true, isSettled: true };
vi.mock('@/hooks/useLanguages', () => ({ useLanguages: () => offered }));
vi.mock('@/hooks/useDefaultLanguage', () => ({ useDefaultLanguage: () => ({ defaultLanguage: offered.enabled[0], isLoaded: true, isSettled: true }) }));
vi.mock('@/hooks/useLanguage', () => ({ useLanguage: () => ({ language }) }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ isAdmin: false, loading: false }) }));
vi.mock('@/hooks/useSiteSettings', () => ({ useSiteSettings: () => ({ siteUrl: 'https://school.test', ownerName: 'School' }) }));
vi.mock('@/components/Navbar', () => ({ Navbar: () => null }));
vi.mock('@/components/Footer', () => ({ Footer: () => null }));
vi.mock('@/components/PageHero', () => ({ PageHero: () => null }));
vi.mock('@/components/ShareButtons', () => ({ ShareButtons: () => null }));
vi.mock('@/components/SystemPage', () => ({ SystemPage: () => null }));

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
  document.head.innerHTML = '';
});

async function call(name: 'rss' | 'og' | 'sitemap', query: Record<string, string> = {}): Promise<string> {
  const { default: handler } = await import(`../../api/${name}.ts`);
  let body = '';
  const res = {
    setHeader() { return res; }, status() { return res; }, send(b: string) { body = b; return res; },
    redirect(to: string) { body = `redirect ${to}`; return res; },
  };
  await handler({ method: 'GET', headers: {}, query }, res);
  return body;
}

const head = (selector: string, attribute: string) => document.head.querySelector(selector)?.getAttribute(attribute);

async function show(Page: typeof Blog | typeof BlogPost, path: string) {
  render(
    <HelmetProvider>
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter initialEntries={[path]}>
          <Routes>{['/:lang/blog', '/:lang/blog/:slug'].map((p) => <Route key={p} path={p} element={<Page />} />)}</Routes>
        </MemoryRouter>
      </QueryClientProvider>
    </HelmetProvider>,
  );
  await waitFor(() => expect(head('link[rel="canonical"]', 'href')).toBeTruthy());
}

const site = 'https://school.test';

describe.each([
  ['sv', ['sv', 'en'], 'sv'], ['en', ['sv', 'en'], 'en'],
  ['sv', ['en'], 'en'], // the post's language is switched off
])('a post in %s on a site with %s is at /%3$s/blog', (lang, enabled, at) => {
  const setUp = () => {
    vi.stubEnv('VITE_SITE_URL', site);
    POST.lang = lang;
    offered.enabled = enabled;
    settings = [{ key: 'languages', value: JSON.stringify({ v: 1, enabled }) }, { key: 'default_language', value: enabled[0] }];
  };

  it('the pages say so, whatever language they are read in', async () => {
    setUp();
    for (const visitor of enabled) {
      language = visitor;
      await show(Blog, `/${visitor}/blog`);
      expect(head('link[rel="canonical"]', 'href')).toBe(`${site}/${visitor}/blog`);
      cleanup();
      document.head.innerHTML = '';

      await show(BlogPost, `/${visitor}/blog/hello`);
      expect(head('link[rel="canonical"]', 'href')).toBe(`${site}/${at}/blog/hello`);
      expect(head('meta[property="og:url"]', 'content')).toBe(`${site}/${at}/blog/hello`);
      const jsonLd = JSON.parse(document.head.querySelector('script[type="application/ld+json"]')!.textContent!);
      expect(jsonLd.mainEntityOfPage['@id']).toBe(`${site}/${at}/blog/hello`);
      cleanup();
      document.head.innerHTML = '';
    }
  });

  it('RSS, the version for link previews and the sitemap say the same', async () => {
    setUp();
    vi.resetModules(); // api/rss reads the setting when it loads
    const rss = await call('rss');
    expect(rss).toContain(`<link>${site}/${enabled[0]}/blog</link>`);
    expect(rss).toContain(`<link>${site}/${at}/blog/hello</link>`);
    // The id is what feed readers know a post by. It keeps the very first address for ever.
    expect(rss).toContain(`<guid isPermaLink="false">${site}/blogg/hello</guid>`);
    for (const asked of [...enabled, '//evil.example']) {
      const og = await call('og', { slug: 'hello', lang: asked });
      expect(og).toContain(`<link rel="canonical" href="${site}/${at}/blog/hello">`);
      expect(og).toContain(`<html lang="${lang}">`);
      expect(await call('og', { lang: asked })).toBe(`redirect /${enabled.includes(asked) ? asked : enabled[0]}/blog`);
    }
    expect(await call('sitemap')).toContain(`<loc>${site}/${at}/blog/hello</loc>`);
  });
});
