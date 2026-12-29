import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, waitFor } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';

const state = vi.hoisted(() => ({
  languages: { enabled: ['sv', 'en'], isLoaded: true, isSettled: true },
  fallback: { defaultLanguage: 'sv', isLoaded: true, isSettled: true },
  redirect: null as string | null,
}));
vi.mock('@/hooks/useLanguages', () => ({ useLanguages: () => state.languages }));
vi.mock('@/hooks/useDefaultLanguage', () => ({ useDefaultLanguage: () => state.fallback }));
vi.mock('@/lib/blogRedirects', () => ({ lookupRedirect: async () => state.redirect }));

import { rememberTabLanguage } from '@/lib/defaultLanguage';
import { AddressGate } from './AddressGate';
import { HomeRedirect } from './HomeRedirect';

let place = '';
const Where = () => { const l = useLocation(); place = l.pathname + l.search + l.hash; return null; };
const Page = () => (useLocation().pathname === '/' ? <HomeRedirect /> : <p>page</p>);
const open = (path: string) => render(<MemoryRouter initialEntries={[path]}><Where /><AddressGate><Page /></AddressGate></MemoryRouter>);

beforeEach(() => {
  state.languages = { enabled: ['sv', 'en'], isLoaded: true, isSettled: true };
  state.fallback = { defaultLanguage: 'sv', isLoaded: true, isSettled: true };
  state.redirect = null;
  document.cookie = 'lang=; max-age=0; path=/';
  vi.spyOn(navigator, 'languages', 'get').mockReturnValue(['fi']);
  vi.spyOn(navigator, 'language', 'get').mockReturnValue('fi');
  rememberTabLanguage('fi'); // nothing the site offers: as if nothing was remembered
});

describe('AddressGate', () => {
  it.each([
    ['/kurser/x?code=A#b', '/sv/courses/x?code=A#b'], ['/about', '/en/about'], ['/en/about', '/en/about'], ['/login', '/login'],
    ['/xx/courses/a', '/sv/courses/a'], // uninstalled
    ['/unknown', '/unknown'],
  ])('%s ends up at %s', async (from, to) => {
    const { findByText } = open(from);
    await findByText('page');
    expect(place).toBe(to);
  });

  it('a language that is switched off gives the same page in one that is on', async () => {
    state.languages.enabled = ['en'];
    const { findByText } = open('/kurser/x?payment=success');
    await findByText('page');
    expect(place).toBe('/en/courses/x?payment=success');
  });

  it('does not decide that a language is off before the setting is known', () => {
    state.languages = { enabled: ['en'], isLoaded: false, isSettled: true };
    open('/sv/about');
    expect(place).toBe('/sv/about');
  });
});

describe('HomeRedirect', () => {
  it('goes to the visitor\'s language: the tab, the cookie, the browser, then the default language', async () => {
    open('/?utm_source=x');
    await waitFor(() => expect(place).toBe('/sv?utm_source=x'));
    vi.spyOn(navigator, 'languages', 'get').mockReturnValue(['en-US']);
    open('/');
    await waitFor(() => expect(place).toBe('/en'));
    document.cookie = 'lang=sv; path=/';
    open('/');
    await waitFor(() => expect(place).toBe('/sv'));
    rememberTabLanguage('en');
    open('/');
    await waitFor(() => expect(place).toBe('/en'));
  });

  it('waits for the settings, but not for ever', async () => {
    state.fallback = { defaultLanguage: 'en', isLoaded: false, isSettled: false };
    open('/');
    expect(place).toBe('/');
    state.fallback = { defaultLanguage: 'en', isLoaded: false, isSettled: true }; // the fetch failed
    open('/');
    await waitFor(() => expect(place).toBe('/en'));
  });

  it('looks up old WordPress links first', async () => {
    state.redirect = '/sv/blog/old-post';
    open('/?p=12');
    await waitFor(() => expect(place).toBe('/sv/blog/old-post'));
    state.redirect = null;
    open('/?p=13');
    await waitFor(() => expect(place).toBe('/sv?p=13'));
  });
});
