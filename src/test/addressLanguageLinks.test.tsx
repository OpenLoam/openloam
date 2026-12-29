import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { HelmetProvider } from 'react-helmet-async';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '@/i18n';
import '@/i18n/adminTexts';
import { detectInitialLanguage } from '@/lib/defaultLanguage';

// What the pages declare and link to when the address decides the language, rendered for real.
const tables = vi.hoisted(() => ({ rows: {} as Record<string, unknown[]> }));
vi.mock('@/integrations/supabase/client', () => {
  /** Every filter is accepted and ignored; the table's rows are the answer. */
  const query = (table: string) => {
    const rows = () => tables.rows[table] ?? [];
    const q: Record<string, unknown> = {
      single: async () => ({ data: rows()[0] ?? null, error: null }),
      maybeSingle: async () => ({ data: rows()[0] ?? null, error: null }),
      then: (done: (r: unknown) => unknown) => Promise.resolve({ data: rows(), error: null, count: rows().length }).then(done),
    };
    for (const m of ['select', 'eq', 'neq', 'in', 'is', 'not', 'gte', 'lte', 'order', 'limit', 'range', 'filter', 'insert', 'update', 'delete']) q[m] = () => q;
    return q;
  };
  return {
    supabase: {
      from: query,
      rpc: async () => ({ data: [], error: null }),
      auth: { getSession: async () => ({ data: { session: null } }) },
    },
  };
});
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: null, session: null, isAdmin: false, canManageCourses: false }) }));
vi.mock('@/hooks/useLanguage', async () => {
  const { useTranslation } = await import('react-i18next');
  return { useLanguage: () => ({ language: useTranslation().i18n.language, setLanguage: async () => {} }) };
});
vi.mock('@/components/Navbar', () => ({ Navbar: () => null }));
vi.mock('@/components/Footer', () => ({ Footer: () => null }));
vi.mock('@/components/RichTextEditor', () => ({ RichTextEditor: () => null }));

import { CampaignLinkButtons } from '@/components/admin/CampaignLinkButtons';
import { BlogTab } from '@/components/admin/BlogTab';
import { CourseLinkButtons } from '@/components/admin/courses/CourseLinkButtons';
import { siteConfig } from '@/config/site';
import About from '@/pages/About';
import CampaignPage from '@/pages/CampaignPage';
import CoursePage from '@/pages/CoursePage';
import ServicePage from '@/pages/ServicePage';
import Services from '@/pages/Services';
import { buildSitemapEntries } from '../../api/_sitemap';
import { allEnabled } from '@/modules/settings';
import { downloadICS } from '@/utils/ics';

const SITE = 'https://school.test';
const show = (path: string, children: ReactNode) => render(
  <HelmetProvider>
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[path]}>{children}</MemoryRouter>
    </QueryClientProvider>
  </HelmetProvider>,
);
/** Opens an address as a new visitor with this browser language. */
async function visit(path: string, browser: string) {
  vi.spyOn(navigator, 'languages', 'get').mockReturnValue([browser]);
  vi.spyOn(navigator, 'language', 'get').mockReturnValue(browser);
  window.history.replaceState(null, '', path);
  await i18n.changeLanguage(detectInitialLanguage());
}
const canonicals = () => [...document.head.querySelectorAll('link[rel="canonical"]')].map((l) => l.getAttribute('href'));

beforeEach(() => {
  document.cookie = 'lang=; max-age=0; path=/';
  tables.rows = { admin_settings: [{ key: 'site_url', value: SITE }] };
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

describe('<link rel="canonical">', () => {
  it.each([['/sv/about', 'en-US', 'Om '], ['/en/about', 'sv-SE', 'About ']])('%s in a %s browser declares itself', async (path, browser, title) => {
    await visit(path, browser);
    show(path, <About />);
    await waitFor(() => expect(canonicals()).toEqual([`${SITE}${path}`]));
    expect(document.title.startsWith(title)).toBe(true);
  });

  it.each([
    ['/sv/courses/x', 'sv', '/sv/courses/x'], ['/en/courses/x', 'sv', '/sv/courses/x'],
    ['/sv/courses/x', 'en', '/en/courses/x'], ['/en/courses/x', 'en', '/en/courses/x'],
  ])('%s with a course in %s declares %s', async (path, language, canonical) => {
    tables.rows.courses = [{ id: 'c', slug: 'x', title: 'X', language, is_published: true, is_free: true, currency: 'SEK', price_cents: 0 }];
    await visit(path, 'en-US');
    show(path, <Routes><Route path="/sv/courses/:slug" element={<CoursePage />} /><Route path="/en/courses/:slug" element={<CoursePage />} /></Routes>);
    await waitFor(() => expect(canonicals()).toEqual([`${SITE}${canonical}`]));
  });

  const blocks = { v: 1, blocks: [{ id: 't', type: 'text', props: { html: '<p>Block text</p>' } }] };

  it.each([
    ['/sv/services', 'en-US', null], ['/en/services', 'sv-SE', null], ['/sv/services?utm_source=x', 'en-US', null],
    ['/sv/services', 'en-US', 'published'], ['/sv/services', 'en-US', 'draft'],
  ])('the service list at %s in a %s browser declares itself (block version: %s)', async (path, browser, status) => {
    if (status) tables.rows.pages = [{ id: 'p', system_key: 'tjanster', slug: 'system-tjanster', lang: 'sv', status, title: 'T', blocks }];
    await visit(path, browser);
    show(path, <Services />);
    if (status) await screen.findByText('Block text');
    await waitFor(() => expect(canonicals()).toEqual([`${SITE}${path.split('?')[0]}`]));
  });

  const servicePage = <Routes>{['/sv/services/:slug', '/en/services/:slug'].map((p) => <Route key={p} path={p} element={<ServicePage />} />)}</Routes>;
  const campaignPage = <Routes>{['/sv/campaign/:slug', '/en/campaign/:slug'].map((p) => <Route key={p} path={p} element={<CampaignPage />} />)}</Routes>;
  const BOTH = { title: 'Rubrik', title_en: 'Title' };
  const SWEDISH = { title: 'Rubrik', title_en: null };
  const sitemap = (rows: object) => buildSitemapEntries({
    languages: ['sv', 'en'], siteDefault: 'sv', modules: allEnabled(), courses: [], instructors: [], services: [], posts: [], pages: [], campaigns: [], ...rows,
  }).map((e) => e.path);

  it.each([
    ['/sv/services/x', BOTH, '/sv/services/x'], ['/en/services/x', BOTH, '/en/services/x'],
    ['/en/services/x?code=SPRING&payment=cancelled', BOTH, '/en/services/x'],
    // Without an English text the page shows the Swedish one, which has one address.
    ['/sv/services/x', SWEDISH, '/sv/services/x'], ['/en/services/x', SWEDISH, '/sv/services/x'],
  ])('the service %s with the texts %o declares %s, which the sitemap lists', async (path, texts, canonical) => {
    const service = { id: 's', slug: 'x', ...texts, currency: 'SEK', price_cents: null, is_published: true };
    tables.rows.services = [service];
    await visit(path, 'en-US');
    show(path, servicePage);
    await waitFor(() => expect(canonicals()).toEqual([`${SITE}${canonical}`]));
    expect(sitemap({ services: [service] })).toContain(canonical);
  });

  it('a service that is not found leads to the list and declares nothing itself', async () => {
    await visit('/en/services/x', 'en-US');
    show('/en/services/x', <Routes><Route path="/en/services/:slug" element={<ServicePage />} /><Route path="/en/services" element="The list" /></Routes>);
    expect(await screen.findByText('The list')).toBeInTheDocument();
    expect(canonicals()).toEqual([]);
  });

  it.each([
    ['/sv/campaign/x', BOTH, null, '/sv/campaign/x'], ['/en/campaign/x', BOTH, null, '/en/campaign/x'],
    ['/en/campaign/x?utm_source=mail', BOTH, null, '/en/campaign/x'], ['/en/campaign/x', SWEDISH, null, '/sv/campaign/x'],
    // An English block version is an English page, also without an English title.
    ['/en/campaign/x', SWEDISH, 'en', '/en/campaign/x'], ['/sv/campaign/x', SWEDISH, 'en', '/sv/campaign/x'], ['/en/campaign/x', SWEDISH, 'sv', '/sv/campaign/x'],
  ])('the campaign %s with the texts %o and the block version %s declares %s, which the sitemap lists', async (path, texts, lang, canonical) => {
    const campaign = {
      id: 'c', slug: 'x', ...texts, status: 'active', starts_at: '2026-01-01T00:00:00Z', ends_at: '2099-01-01T00:00:00Z', campaign_items: [], coupons: null,
    };
    const pages = lang ? [{ id: 'p', lang, status: 'published', title: 'T', slug: 'kampanj-x', system_key: null, campaign_id: 'c', blocks }] : [];
    Object.assign(tables.rows, { campaigns: [campaign], pages });
    await visit(path, 'en-US');
    show(path, campaignPage);
    await waitFor(() => expect(canonicals()).toEqual([`${SITE}${canonical}`]));
    expect(sitemap({ campaigns: [campaign], pages })).toContain(canonical);
  });

  it('the preview of a campaign declares the address without ?preview= and stays out of search engines', async () => {
    tables.rows.campaigns = [{ id: 'c', slug: 'x', ...BOTH, status: 'draft', starts_at: '2026-01-01T00:00:00Z', ends_at: '2099-01-01T00:00:00Z', campaign_items: [], coupons: null }];
    await visit('/en/campaign/x?preview=1', 'en-US');
    show('/en/campaign/x?preview=1', campaignPage);
    await waitFor(() => expect(canonicals()).toEqual([`${SITE}/en/campaign/x`]));
    expect(document.head.querySelector('meta[name="robots"]')).toHaveAttribute('content', 'noindex');
  });
});

describe('links that are opened by someone else, or later', () => {
  it.each([['sv', 'en', '/en/courses/x'], ['en', 'sv', '/sv/courses/x']])('an admin in %s copies the link of a course in %s', async (admin, language, path) => {
    const writeText = vi.fn(async () => {});
    vi.stubGlobal('navigator', Object.assign(Object.create(navigator), { clipboard: { writeText } }));
    await i18n.changeLanguage(admin);
    show('/admin', <CourseLinkButtons slug="x" language={language} />);
    fireEvent.click(screen.getByRole('button'));
    expect(writeText).toHaveBeenCalledWith(`${window.location.origin}${path}`);
    expect(screen.getByRole('link')).toHaveAttribute('href', `${window.location.origin}${path}`);
  });

  it.each([['en', /Svenska/, '/sv/campaign/x'], ['en', /English/, '/en/campaign/x'], ['sv', /Svenska/, '/sv/campaign/x'], ['sv', /Español/, '/es/campaign/x']])(
    'an admin in %s copies the campaign address %s', async (admin, label, path) => {
      const writeText = vi.fn(async () => {});
      vi.stubGlobal('navigator', Object.assign(Object.create(navigator), { clipboard: { writeText } }));
      await i18n.changeLanguage(admin);
      show('/admin', <CampaignLinkButtons name="Spring sale" slug="x" />);
      const button = screen.getByRole('button', { name: label });
      expect(button).toHaveAccessibleName(expect.stringContaining('Spring sale'));
      expect(button).toHaveAccessibleName(expect.stringContaining(button.textContent!)); // the visible SV/EN
      fireEvent.click(button);
      expect(writeText).toHaveBeenCalledWith(`${window.location.origin}${path}`);
    });

  it.each([['sv', '/sv/community'], ['en', '/en/community']])('the calendar file of a visitor in %s links to %s', async (language, path) => {
    let file: Blob | undefined;
    vi.stubGlobal('URL', Object.assign(class extends URL {}, { createObjectURL: (b: Blob) => { file = b; return 'blob:x'; }, revokeObjectURL: () => {} }));
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    await i18n.changeLanguage(language);
    downloadICS({ title: 'T', startTime: '2026-04-10T13:30:00+00:00', eventDate: '2026-04-10', durationMinutes: 60 });
    const text = await new Promise((done) => {
      const reader = new FileReader();
      reader.onload = () => done(reader.result);
      reader.readAsText(file!);
    });
    expect(text).toContain(`\r\nURL:${siteConfig.url}${path}\r\n`);
  });

  it.each([['sv', '/sv/blog/post'], ['en', '/en/blog/post']])('the Discord message about a post in %s links to %s', async (lang, path) => {
    tables.rows.blog_posts = [{ id: 'p', slug: 'post', title: 'Post', body: 'Text', lang, is_published: true, published_at: '2026-01-01', blog_post_tags: [] }];
    tables.rows.profiles = [{ discord_user_id: '1' }];
    const fetchFn = vi.fn(async (_url: string, _init: RequestInit) => new Response('{"sent":1,"failed":0}'));
    vi.stubGlobal('fetch', fetchFn);
    await i18n.changeLanguage(lang === 'sv' ? 'en' : 'sv'); // the admin's language must not matter
    show('/admin', <BlogTab initialEditId="p" />);
    fireEvent.click(within(await screen.findByRole('dialog')).getAllByRole('switch').at(-1)!); // notify on Discord
    fireEvent.click(screen.getByRole('button', { name: i18n.t('common.save', { ns: 'admin' }) }));
    await waitFor(() => expect(fetchFn).toHaveBeenCalled());
    const [endpoint, init] = fetchFn.mock.calls[0];
    expect(endpoint).toBe('/api/discord-notify');
    expect(JSON.parse(init.body as string).url).toBe(`${siteConfig.url}${path}`);
  });
});
