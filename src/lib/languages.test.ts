import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  INSTALLED_CODES, LANGUAGES_CACHE_KEY, cacheEnabledLanguages, cleanEnabled, contentLang, languageLocale,
  languageName, pageLanguages, pageVersion, parseEnabledLanguages, readCachedEnabledLanguages, serializeEnabledLanguages,
} from './languages';
import { detectInitialLanguage, detectLanguage, pickLanguage, writeLanguageCookie } from './defaultLanguage';
import { route } from './routes';
import { localeFor } from './formatDate';

// A fixed list, so that the test does not depend on which packs the site has installed.
vi.mock('@/i18n/installedLanguages.generated', () => ({
  PACK_LANGUAGES: [{ code: 'sv', name: 'Svenska', locale: 'sv-SE', help: true }],
}));

const ALL = [...INSTALLED_CODES];

describe('enabled languages', () => {
  it('a missing or broken setting gives all installed languages, as before the setting existed', () => {
    for (const raw of [null, undefined, '', '{broken', 'null', '[]', '{"v":2,"enabled":["en"]}', '{"v":1}', '{"v":1,"enabled":[]}', '{"v":1,"enabled":["xx"]}', '{"v":1,"enabled":"en"}']) {
      expect(parseEnabledLanguages(raw), String(raw)).toEqual(ALL);
    }
  });
  it('unknown codes and duplicates are dropped and the order is the register\'s', () => {
    expect(parseEnabledLanguages('{"v":1,"enabled":["en"]}')).toEqual(['en']);
    expect(cleanEnabled(['en', 'xx', 'sv', 'en', 7])).toEqual(ALL);
  });
  it('survives a round trip', () => {
    expect(parseEnabledLanguages(serializeEnabledLanguages(['en']))).toEqual(['en']);
  });
});

describe('an unknown language is safe everywhere', () => {
  it('falls back to English text, paths and locale', () => {
    expect(contentLang('de')).toBe('en');
    expect(languageName('de')).toBe('de');
    expect(languageLocale('de')).toBe('en-GB');
    expect(localeFor('sv')).toBe('sv-SE');
    expect(route('courses', 'de', 'x')).toBe('/en/courses/x');
    expect(route('courses', 'sv', 'x')).toBe('/sv/courses/x');
  });
});

describe('language order among the enabled languages', () => {
  beforeEach(() => {
    document.cookie = 'lang=; max-age=0; path=/';
    localStorage.removeItem(LANGUAGES_CACHE_KEY);
  });
  it('a switched-off language never wins, not as own choice, browser or default', () => {
    expect(pickLanguage({ explicit: 'sv', browser: ['sv-SE'], installationDefault: 'sv', enabled: ['en'] })).toBe('en');
    expect(pickLanguage({ explicit: 'en', browser: ['en'], installationDefault: 'en', enabled: ['sv'] })).toBe('sv');
    expect(pickLanguage({ explicit: 'sv', enabled: ['sv', 'en'] })).toBe('sv');
  });
  it('the cached list applies at startup, before the settings are fetched', () => {
    writeLanguageCookie('sv');
    expect(detectInitialLanguage()).toBe('sv');
    cacheEnabledLanguages(['en']);
    expect(readCachedEnabledLanguages()).toEqual(['en']);
    expect(detectInitialLanguage()).toBe('en');
    localStorage.setItem(LANGUAGES_CACHE_KEY, '{broken');
    expect(detectInitialLanguage()).toBe('sv');
  });
  it('a cookie or browser language that is off gives the default language', () => {
    const spy = vi.spyOn(navigator, 'languages', 'get').mockReturnValue(['sv-SE']);
    const spy2 = vi.spyOn(navigator, 'language', 'get').mockReturnValue('sv-SE');
    writeLanguageCookie('sv');
    expect(detectLanguage(['sv', 'en'], 'en')).toBe('sv');
    expect(detectLanguage(['en'], 'en')).toBe('en');
    spy.mockRestore(); spy2.mockRestore();
  });
});

describe('pages in several languages', () => {
  const rows = (...langs: string[]) => langs.map((lang) => ({ lang }));

  it('shows the own language first, then English, then Swedish, then what there is', () => {
    expect(pageVersion(rows('sv', 'en', 'es'), 'es')?.lang).toBe('es');
    expect(pageVersion(rows('sv', 'en'), 'es')?.lang).toBe('en');
    expect(pageVersion(rows('fr', 'sv'), 'es')?.lang).toBe('sv');
    expect(pageVersion(rows('fr'), 'sv')?.lang).toBe('fr');
    expect(pageVersion([], 'sv')).toBeUndefined();
  });

  it('offers the site\'s languages plus those that already have a version', () => {
    expect(pageLanguages(['es', 'en'], ['sv', 'en'])).toEqual(['es', 'en', 'sv']);
  });
});
