import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ADDRESS_LANGUAGE_KEY, DEFAULT_LANGUAGE_CACHE_KEY, detectInitialLanguage } from '@/lib/defaultLanguage';
import { applyHtmlMeta } from '@/lib/htmlMeta';
import { INSTALLED_CODES, LANGUAGES_CACHE_KEY } from '@/lib/languages';

// The real script in index.html, with the build's values filled in.
const html = applyHtmlMeta(readFileSync(resolve(__dirname, '../../index.html'), 'utf8'), {});
const script = /<script>([\s\S]*?)<\/script>/.exec(html)![1];

function htmlLang(): string {
  document.documentElement.lang = 'en'; // the static value
  new Function(script)();
  return document.documentElement.lang;
}

function visit({ path = '/', browser = 'en-US', cookie, enabled, fallback, remembered }: {
  path?: string; browser?: string; cookie?: string; enabled?: string[]; fallback?: string; remembered?: string;
}) {
  document.cookie = cookie ? `lang=${cookie}; path=/` : 'lang=; max-age=0; path=/';
  localStorage.clear();
  sessionStorage.clear();
  if (remembered) sessionStorage.setItem(ADDRESS_LANGUAGE_KEY, remembered);
  if (enabled) localStorage.setItem(LANGUAGES_CACHE_KEY, JSON.stringify(enabled));
  if (fallback) localStorage.setItem(DEFAULT_LANGUAGE_CACHE_KEY, fallback);
  window.history.replaceState(null, '', path);
  vi.spyOn(navigator, 'languages', 'get').mockReturnValue([browser]);
  vi.spyOn(navigator, 'language', 'get').mockReturnValue(browser);
}

describe('<html lang> before the app starts (the script in index.html)', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => {
    vi.restoreAllMocks();
    visit({});
    vi.restoreAllMocks();
    localStorage.clear();
  });

  it('has its placeholders filled in', () => {
    expect(script).not.toContain('{{');
  });

  it.each([
    ['/om', 'en-US', undefined, 'sv'], ['/about', 'sv-SE', undefined, 'en'],
    ['/kurser/x', 'en-US', undefined, 'sv'], ['/', 'sv-SE', undefined, 'sv'], ['/', 'en-US', undefined, 'en'],
    ['/om', 'sv-SE', 'en', 'sv'], ['/en/about', 'sv-SE', 'sv', 'en'], ['/sv', 'en-US', undefined, 'sv'], ['/login', 'en-US', 'sv', 'sv'],
  ])('%s in a %s browser with the cookie %s is %s', (path, browser, cookie, lang) => {
    visit({ path, browser, cookie });
    expect(htmlLang()).toBe(lang);
  });

  it('gives the same language as the app in every combination', () => {
    const third = INSTALLED_CODES.find((c) => c !== 'sv' && c !== 'en');
    for (const path of ['/', '/sv', '/EN/about', '/sv/courses/x', '/xx/about', '/om', '/OM/', '/about', '/kampanj/x', '/page/x', '/app/kurs/x', '/nytt-losenord', '/unsubscribe', '/unknown'])
      for (const browser of ['sv-SE', 'en-US', 'fr-FR', ...(third ? [third] : [])])
        for (const cookie of [undefined, 'sv', 'en', 'xx'])
          for (const enabled of [undefined, ['sv'], ['en'], ['sv', 'en']])
            for (const fallback of [undefined, 'sv', 'en'])
              for (const remembered of [undefined, 'sv', 'en', 'xx']) {
                visit({ path, browser, cookie, enabled, fallback, remembered });
                expect(htmlLang(), JSON.stringify({ path, browser, cookie, enabled, fallback, remembered })).toBe(detectInitialLanguage());
              }
  });
});
