import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import i18n from '@/i18n';

/** The real hooks against a fake admin_settings, whose answers the tests let through one at a time. */
type Row = { key: string; value: string };
let rows: Record<string, string>;
let mode: 'answer' | 'hang' | 'fail';
let reads: string[];
let waiting: (() => void)[];

vi.mock('@/integrations/supabase/client', () => {
  const read = (keys: string[], single: boolean) => new Promise((resolve) => {
    reads.push(...keys);
    const answer = () => {
      if (mode === 'fail') { resolve({ data: null, error: { message: 'down' } }); return; }
      const found: Row[] = keys.filter((k) => k in rows).map((key) => ({ key, value: rows[key] }));
      resolve({ data: single ? found[0] ?? null : found, error: null });
    };
    if (mode === 'hang') waiting.push(answer); else answer();
  });
  return {
    supabase: { from: () => ({ select: () => ({
      eq: (_: string, key: string) => ({ maybeSingle: () => read([key], true) }),
      in: (_: string, keys: string[]) => read(keys, false),
    }) }) },
  };
});
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: null, canManageCourses: false, signOut: vi.fn() }) }));
vi.mock('@/hooks/useLanguage', () => ({ useLanguage: () => ({ language: 'en', setLanguage: vi.fn() }) }));
vi.mock('@/components/LanguageSwitcher', () => ({ LanguageSwitcher: () => null }));

import { Navbar } from './Navbar';
import { HEADER_WAIT_MS, resetHeaderWait } from '@/hooks/useHeaderContent';
import { NAVIGATION_QUERY_KEY } from '@/hooks/useNavigation';
import { HEADER_CACHE_KEY, parseHeaderCache } from '@/lib/headerCache';
import type { Navigation } from '@/lib/navigation';

const menu = (...labels: string[]): Navigation => ({
  v: 1, items: labels.map((en) => ({ type: 'page', target: 'about', label: { sv: en, en } })),
});
let client: QueryClient;
const cache = () => parseHeaderCache(localStorage.getItem(HEADER_CACHE_KEY));
/** The layout with the logo in the middle: the menu comes before it. */
const centred = () => !!(link('My menu')!.compareDocumentPosition(link('My site')!) & Node.DOCUMENT_POSITION_FOLLOWING);
const newClient = (retry: number | false = false) => new QueryClient({ defaultOptions: { queries: { retry } } });
const show = () => render(<QueryClientProvider client={client}><MemoryRouter><Navbar /></MemoryRouter></QueryClientProvider>);
/** A new page load: new query client, and only localStorage is left. */
const reload = () => { cleanup(); client = newClient(); resetHeaderWait(); return show(); };
const tick = (ms = 0) => act(() => vi.advanceTimersByTimeAsync(ms));
const link = (name: string) => screen.queryByRole('link', { name });
const logoLink = () => document.querySelector('nav a[href="/en"]');
const expectNothing = () => {
  for (const name of ['Services', 'Courses', 'Blog', 'Book a call', 'My menu', 'Write to us']) expect(link(name)).toBeNull();
};

beforeEach(async () => {
  await i18n.changeLanguage('en');
  vi.useFakeTimers();
  window.innerWidth = 1280;
  localStorage.clear();
  resetHeaderWait();
  client = newClient();
  mode = 'answer'; reads = []; waiting = [];
  rows = {
    navigation: JSON.stringify(menu('My menu')),
    nav_cta_labels: JSON.stringify({ v: 1, labels: { en: 'Write to us', sv: 'Skriv' } }),
    site_name: 'My site',
    owner_name: 'Kim Owner',
    contact_email: 'kim@example.com',
    design_tokens: JSON.stringify({ v: 1, header: { style: 'light', layout: 'logoCenter' } }),
  };
});
afterEach(() => { cleanup(); vi.useRealTimers(); onlineManager.setOnline(true); window.innerWidth = 1024; });

describe('the header before the settings have arrived', () => {
  it('shows no menu, button or logo on a first visit, but the sign-in buttons', async () => {
    mode = 'hang';
    show();
    await tick(1000);
    expectNothing();
    expect(screen.queryByText('My Coaching Platform')).toBeNull();
    expect(screen.queryAllByRole('link')).toEqual([]);
    const pendingLogo = logoLink();
    expect(pendingLogo).toHaveAttribute('tabindex', '-1');
    expect(pendingLogo).toHaveAttribute('aria-hidden', 'true');
    expect(screen.getByRole('button', { name: 'Log in' })).toBeInTheDocument();
    act(() => waiting.forEach((answer) => answer()));
    mode = 'answer';
    await tick();
    act(() => waiting.forEach((answer) => answer()));
    await tick();
    expect(link('My menu')).toBeInTheDocument();
    expect(link('Write to us')).toBeInTheDocument();
    expect(link('My site')).toBeInTheDocument();
    expect(logoLink()).toBe(pendingLogo); // the same element, now an ordinary link
    expect(pendingLogo).not.toHaveAttribute('tabindex');
    expect(pendingLogo).not.toHaveAttribute('aria-hidden');
  });

  it('shows the saved menu at once on a reload, and fetches again', async () => {
    show();
    await tick();
    expect(link('My menu')).toBeInTheDocument();

    mode = 'hang'; reads = [];
    reload();
    expect(link('My menu')).toBeInTheDocument();
    expect(link('Write to us')).toBeInTheDocument();
    expect(link('My site')).toBeInTheDocument();
    expect(link('Services')).toBeNull();
    expect(reads).toEqual(expect.arrayContaining(['navigation', 'modules', 'nav_cta_labels', 'design_tokens']));
  });

  it('lets the fetched values win over the cached ones, and caches them', async () => {
    show();
    await tick();
    rows.navigation = JSON.stringify(menu('Changed'));
    rows.nav_cta_enabled = 'false';
    reload();
    expect(link('My menu')).toBeInTheDocument();
    await tick();
    expect(link('Changed')).toBeInTheDocument();
    expect(link('My menu')).toBeNull();
    expect(link('Write to us')).toBeNull();
    expect(parseHeaderCache(localStorage.getItem(HEADER_CACHE_KEY)).navigation).toEqual(menu('Changed'));
  });

  it('caches a menu that the admin saves', async () => {
    show();
    await tick();
    act(() => { client.setQueryData(NAVIGATION_QUERY_KEY, menu('Saved now')); });
    await tick();
    mode = 'hang';
    reload();
    expect(link('Saved now')).toBeInTheDocument();
  });

  it('does not show items of a disabled module, neither on a first visit nor on a reload', async () => {
    rows = { modules: JSON.stringify({ v: 1, enabled: { blog: false } }) };
    mode = 'hang';
    show();
    expectNothing();
    mode = 'answer';
    act(() => waiting.forEach((answer) => answer()));
    await tick();
    expect(link('Services')).toBeInTheDocument();
    expect(link('Blog')).toBeNull();
    mode = 'hang';
    reload();
    expect(link('Services')).toBeInTheDocument();
    expect(link('Blog')).toBeNull();
  });

  it('caches nothing about the owner', async () => {
    show();
    await tick();
    expect(localStorage.getItem(HEADER_CACHE_KEY)).toContain('My site');
    expect(localStorage.getItem(HEADER_CACHE_KEY)).not.toMatch(/kim/i);
  });
});

describe('the header when the settings cannot be read', () => {
  it('shows the defaults on a first visit, and does not cache them', async () => {
    mode = 'fail';
    show();
    await tick();
    expect(link('Services')).toBeInTheDocument();
    expect(link('Book a call')).toBeInTheDocument();
    expect(cache()).toEqual({ design: { style: 'light' } }); // only what goes with the default colours
  });

  it('keeps the cached menu, logo and button, but follows the theme to its defaults', async () => {
    show();
    await tick();
    const before = cache();
    expect(before.design).toEqual({ style: 'light', layout: 'logoCenter' });
    expect(centred()).toBe(true);
    mode = 'fail';
    reload();
    await tick();
    expect(link('My menu')).toBeInTheDocument();
    expect(link('Write to us')).toBeInTheDocument();
    expect(link('My site')).toBeInTheDocument();
    expect(link('Services')).toBeNull();
    expect(centred()).toBe(false);
    expect(cache()).toEqual({ ...before, design: { style: 'light' } });
  });

  it('does not wait when the browser is offline', async () => {
    onlineManager.setOnline(false);
    show();
    await tick();
    expect(link('Services')).toBeInTheDocument();
  });

  it('gives up on a read that never ends, and still takes a late answer', async () => {
    mode = 'hang';
    show();
    await tick(HEADER_WAIT_MS - 1);
    expectNothing();
    await tick(1);
    expect(link('Services')).toBeInTheDocument();
    mode = 'answer';
    act(() => waiting.forEach((answer) => answer()));
    await tick();
    expect(link('My menu')).toBeInTheDocument();
    expect(link('Services')).toBeNull();
  });

  it('does not start the wait over on the next page', async () => {
    mode = 'hang';
    const { unmount } = show();
    await tick(HEADER_WAIT_MS - 1000);
    unmount();
    const next = show();
    await tick(1000);
    expect(link('Services')).toBeInTheDocument();
    next.unmount();
    show(); // the read is still pending, but the defaults are already known to be all there is
    expect(link('Services')).toBeInTheDocument();
  });

  it('works without localStorage', async () => {
    const get = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('off'); });
    const set = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('off'); });
    show();
    expectNothing();
    await tick();
    expect(link('My menu')).toBeInTheDocument();
    get.mockRestore(); set.mockRestore();
  });
});
