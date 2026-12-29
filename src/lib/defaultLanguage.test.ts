import { describe, it, expect, beforeEach, vi } from 'vitest';
import i18n from '@/i18n';
import {
  parseDefaultLanguage, pickLanguage, toSupportedLanguage, detectInitialLanguage,
  writeLanguageCookie, cacheDefaultLanguage, DEFAULT_LANGUAGE_CACHE_KEY,
} from '@/lib/defaultLanguage';
import { addressLang } from '@/lib/routes';

// A fixed list, so that the test does not depend on which packs the site has installed.
vi.mock('@/i18n/installedLanguages.generated', () => ({
  PACK_LANGUAGES: [{ code: 'sv', name: 'Svenska', locale: 'sv-SE', help: true }],
}));

describe('parseDefaultLanguage', () => {
  it('reads sv and en', () => {
    expect(parseDefaultLanguage('sv')).toBe('sv');
    expect(parseDefaultLanguage('en')).toBe('en');
    expect(parseDefaultLanguage(' sv ')).toBe('sv');
    expect(parseDefaultLanguage('"sv"')).toBe('sv');
  });
  it('a missing or broken value gives English', () => {
    expect(parseDefaultLanguage(null)).toBe('en');
    expect(parseDefaultLanguage(undefined)).toBe('en');
    expect(parseDefaultLanguage('')).toBe('en');
    expect(parseDefaultLanguage('{trasig')).toBe('en');
    expect(parseDefaultLanguage('de')).toBe('en');
    expect(parseDefaultLanguage('{"v":1}')).toBe('en');
  });
});

describe('toSupportedLanguage', () => {
  it('takes the language code from regional variants', () => {
    expect(toSupportedLanguage('sv-SE')).toBe('sv');
    expect(toSupportedLanguage('EN_us')).toBe('en');
    expect(toSupportedLanguage('de-DE')).toBeNull();
    expect(toSupportedLanguage(null)).toBeNull();
  });
});

describe('pickLanguage: language order', () => {
  it('an explicit choice wins over browser and default language', () => {
    expect(pickLanguage({ explicit: 'sv', browser: ['en-US'], installationDefault: 'en' })).toBe('sv');
    expect(pickLanguage({ explicit: 'en', browser: ['sv-SE'], installationDefault: 'sv' })).toBe('en');
  });
  it('the browser\'s Swedish or English wins over the default language', () => {
    expect(pickLanguage({ browser: ['sv-SE'], installationDefault: 'en' })).toBe('sv');
    expect(pickLanguage({ browser: ['en-GB'], installationDefault: 'sv' })).toBe('en');
    expect(pickLanguage({ browser: ['de-DE', 'sv'], installationDefault: 'en' })).toBe('sv');
  });
  it('another browser language gives the default language', () => {
    expect(pickLanguage({ browser: ['de-DE'], installationDefault: 'sv' })).toBe('sv');
    expect(pickLanguage({ browser: ['fr'], installationDefault: 'en' })).toBe('en');
  });
  it('with nothing gives English', () => {
    expect(pickLanguage({})).toBe('en');
    expect(pickLanguage({ browser: [], installationDefault: 'xx' })).toBe('en');
  });
});

describe('pickLanguage: the address', () => {
  const both = { enabled: ['sv', 'en'] };
  it('decides over the browser and the default language', () => {
    expect(pickLanguage({ ...both, address: 'sv', browser: ['en-US'], installationDefault: 'en' })).toBe('sv');
    expect(pickLanguage({ ...both, address: 'en', browser: ['sv-SE'], installationDefault: 'sv' })).toBe('en');
    expect(pickLanguage({ ...both, address: 'sv' })).toBe('sv');
  });
  it('decides over an explicit choice too', () => {
    expect(pickLanguage({ ...both, explicit: 'en', address: 'sv', browser: ['sv'] })).toBe('sv');
  });
  it('says nothing when its language is switched off, or when it belongs to no language', () => {
    expect(pickLanguage({ enabled: ['en'], address: 'sv', browser: ['sv'] })).toBe('en');
    expect(pickLanguage({ ...both, address: null, browser: ['sv-SE'], installationDefault: 'en' })).toBe('sv');
  });
});

describe('addressLang', () => {
  it.each([
    ['/sv', 'sv'], ['/en/', 'en'], ['/sv/about', 'sv'], ['/EN/courses/x', 'en'],
    // Old addresses
    ['/om', 'sv'], ['/about', 'en'], ['/OM/', 'sv'], ['/kurser/en-kurs', 'sv'], ['/courses/a-course', 'en'],
    ['/sida/faq', 'sv'], ['/page/faq', 'en'], ['/kampanj/x', 'sv'], ['/campaign/x', 'en'], ['/integritet', 'sv'],
  ])('%s belongs to %s', (path, lang) => expect(addressLang(path)).toBe(lang));
  it.each([
    '/', '', '/login', '/signup', '/admin', '/app', '/app/kurs/x', '/app/course/x', '/unknown', '/omega', '/svenska', '/de/about',
    // Linked with a fixed path from emails and Supabase Auth, whatever the reader's language.
    '/avregistrering', '/unsubscribe', '/bekrafta-prenumeration', '/confirm-subscription',
    '/glomt-losenord', '/nytt-losenord', '/new-password', '/auth/confirm',
  ])('%s says nothing', (path) => expect(addressLang(path)).toBeNull());
});

describe('start language in the browser', () => {
  beforeEach(() => {
    document.cookie = 'lang=; max-age=0; path=/';
    localStorage.removeItem(DEFAULT_LANGUAGE_CACHE_KEY);
    sessionStorage.clear();
  });

  it('the cookie (own choice) wins', () => {
    writeLanguageCookie('sv');
    expect(detectInitialLanguage()).toBe('sv');
  });

  it('cached default language is used when the browser is not sv/en', () => {
    const spy = vi.spyOn(navigator, 'languages', 'get').mockReturnValue(['de-DE']);
    const spy2 = vi.spyOn(navigator, 'language', 'get').mockReturnValue('de-DE');
    expect(detectInitialLanguage()).toBe('en');
    cacheDefaultLanguage('sv');
    expect(detectInitialLanguage()).toBe('sv');
    spy.mockRestore();
    spy2.mockRestore();
  });
});

describe('i18next', () => {
  it('missing keys fall back to English', () => {
    expect(i18n.options.fallbackLng).toEqual(['en']);
  });
  it('Swedish can still be chosen and <html lang> follows', async () => {
    await i18n.changeLanguage('sv');
    expect(i18n.language).toBe('sv');
    expect(document.documentElement.lang).toBe('sv');
    await i18n.changeLanguage('en');
    expect(document.documentElement.lang).toBe('en');
    await i18n.changeLanguage('sv');
  });
});
