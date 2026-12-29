import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, render, waitFor } from '@testing-library/react';
import { BrowserRouter, useLocation, useNavigate, type NavigateFunction } from 'react-router-dom';
import i18n from '@/i18n';
import { detectInitialLanguage } from '@/lib/defaultLanguage';

let mockUser: { id: string } | null = null;
let profileResolve: (v: { data: { preferred_language: string } }) => void = () => {};
let defaultLang = 'en';
let defaultLoaded = true;
let languages = { enabled: ['sv', 'en'], isLoaded: true, isSettled: true };

vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: mockUser }) }));
vi.mock('@/hooks/useDefaultLanguage', () => ({
  useDefaultLanguage: () => ({ defaultLanguage: defaultLang, isLoaded: defaultLoaded }),
}));
vi.mock('@/hooks/useLanguages', () => ({ useLanguages: () => languages }));
vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    from: () => ({
      select: () => ({ eq: () => ({ single: () => new Promise((r) => { profileResolve = r; }) }) }),
      update: () => ({ eq: async () => ({}) }),
    }),
  },
}));

import { useLanguage } from '@/hooks/useLanguage';
import { LanguageProvider } from './LanguageContext';

let go: NavigateFunction = () => {};
let choose: (lang: string) => Promise<void> = async () => {};
let place = '';
const Page = () => {
  go = useNavigate();
  choose = useLanguage().setLanguage;
  const { pathname, search, hash } = useLocation();
  place = pathname + search + hash;
  return null;
};
/** The provider at the browser's address. */
const mount = () => render(<BrowserRouter><LanguageProvider><Page /></LanguageProvider></BrowserRouter>);

/** Loads the page at an address, as i18n does at startup. */
const arrive = (path: string) => {
  window.history.replaceState(null, '', path);
  return i18n.changeLanguage(detectInitialLanguage());
};
const browser = (language: string) => {
  vi.spyOn(navigator, 'languages', 'get').mockReturnValue([language]);
  vi.spyOn(navigator, 'language', 'get').mockReturnValue(language);
};

describe('LanguageProvider', () => {
  beforeEach(async () => {
    document.cookie = 'lang=; max-age=0; path=/';
    sessionStorage.clear();
    mockUser = null; defaultLang = 'en'; defaultLoaded = true;
    languages = { enabled: ['sv', 'en'], isLoaded: true, isSettled: true };
    vi.spyOn(navigator, 'languages', 'get').mockReturnValue(['de-DE']);
    vi.spyOn(navigator, 'language', 'get').mockReturnValue('de-DE');
    await arrive('/');
    await i18n.changeLanguage('en');
  });

  it('the default language applies without an own choice', async () => {
    defaultLang = 'sv';
    mount();
    await waitFor(() => expect(i18n.language).toBe('sv'));
  });

  it('the profile\'s language wins over the default language for a logged-in user', async () => {
    defaultLang = 'sv';
    mockUser = { id: 'u1' };
    mount();
    // the default language must not be applied while the profile loads
    expect(i18n.language).toBe('en');
    profileResolve({ data: { preferred_language: 'en' } });
    await waitFor(() => expect(i18n.language).toBe('en'));
  });

  it('a profile with Swedish switches to Swedish even when the default language is English', async () => {
    mockUser = { id: 'u1' };
    mount();
    profileResolve({ data: { preferred_language: 'sv' } });
    await waitFor(() => expect(i18n.language).toBe('sv'));
  });

  it('a switched-off language is left, also when it comes from the cookie or the profile', async () => {
    await i18n.changeLanguage('sv');
    document.cookie = 'lang=sv; path=/';
    languages = { enabled: ['en'], isLoaded: true, isSettled: true };
    mockUser = { id: 'u1' };
    mount();
    profileResolve({ data: { preferred_language: 'sv' } });
    await waitFor(() => expect(i18n.language).toBe('en'));
  });

  it('the default language applies even if the list of languages could not be fetched', async () => {
    defaultLang = 'sv';
    languages = { enabled: ['sv', 'en'], isLoaded: false, isSettled: true };
    mount();
    await waitFor(() => expect(i18n.language).toBe('sv'));
  });

  it('the address decides, over the cookie, the profile and the browser', async () => {
    browser('en-US');
    document.cookie = 'lang=en; path=/';
    mockUser = { id: 'u1' };
    await arrive('/sv/about');
    mount();
    profileResolve({ data: { preferred_language: 'en' } });
    await act(async () => {});
    expect(i18n.language).toBe('sv');
    act(() => go('/en/about'));
    expect(i18n.language).toBe('en');
    act(() => go(-1));
    await waitFor(() => expect(i18n.language).toBe('sv'));
    act(() => go('/app')); // no language in the address: the profile's
    await waitFor(() => expect(i18n.language).toBe('en'));
  });

  it('pages without a language keep the one the visitor came from, without a cookie', async () => {
    browser('en-US');
    await arrive('/sv/about');
    mount();
    act(() => go('/login'));
    expect(i18n.language).toBe('sv');
    expect(document.cookie).not.toContain('lang=');
  });

  it('a reload keeps the language of the address until the tab is closed', async () => {
    browser('en-US');
    await arrive('/sv/about');
    await arrive('/login');
    expect(i18n.language).toBe('sv');
    await arrive('/en');
    await arrive('/login');
    expect(i18n.language).toBe('en');
    sessionStorage.clear(); // a new tab
    document.cookie = 'lang=sv; path=/';
    await arrive('/login');
    expect(i18n.language).toBe('sv');
    document.cookie = 'lang=; max-age=0; path=/';
    sessionStorage.clear();
    await arrive('/login');
    expect(i18n.language).toBe('en');
  });

  it('works when the browser blocks storage', async () => {
    browser('en-US');
    const blocked = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked'); });
    try {
      await arrive('/sv/about');
      mount();
      act(() => go('/login'));
      expect(i18n.language).toBe('sv');
    } finally {
      blocked.mockRestore();
    }
  });

  it('the address says nothing when its language is switched off', async () => {
    languages = { enabled: ['en'], isLoaded: true, isSettled: true };
    await arrive('/sv/about');
    expect(i18n.language).toBe('sv'); // the setting is not known yet
    mount();
    await waitFor(() => expect(i18n.language).toBe('en'));
  });

  it('the language switcher goes to the same page, with ? and #', async () => {
    await arrive('/sv/courses/x?code=SPRING#price');
    mount();
    await act(() => choose('en'));
    expect(place).toBe('/en/courses/x?code=SPRING#price');
    expect(i18n.language).toBe('en');
    await act(() => choose('sv'));
    expect(place).toBe('/sv/courses/x?code=SPRING#price');
    expect(i18n.language).toBe('sv');
    expect(document.cookie).toContain('lang=sv');
  });

  it.each(['/sv/about', '/login'])('the language switcher works at %s when cookies cannot be written', async (path) => {
    browser('sv-SE');
    const cookie = vi.spyOn(document, 'cookie', 'get').mockReturnValue('');
    const write = vi.spyOn(document, 'cookie', 'set').mockImplementation(() => {});
    try {
      await arrive(path);
      mount();
      expect(i18n.language).toBe('sv');
      await act(() => choose('en'));
      expect(i18n.language).toBe('en');
      act(() => go('/signup'));
      expect(i18n.language).toBe('en');
    } finally {
      cookie.mockRestore();
      write.mockRestore();
    }
  });
});
