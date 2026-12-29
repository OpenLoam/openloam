import { describe, expect, it } from 'vitest';
import { matchRoutes, createRoutesFromElements } from 'react-router-dom';
import middleware, { config } from '../../middleware';
import vercel from '../../vercel.json';
import { INSTALLED_CODES } from '@/lib/languages';
import {
  OLD_ADDRESS_PARTS, addressLang, currentPath, inLanguage, offeredAddressLang, pathWithoutLang, route, uninstalledLanguagePath,
} from '@/lib/routes';
import { isPathEnabled } from '@/modules/registry';
import { DEFAULT_MODULE_SETTINGS } from '@/modules/settings';
import { isPathAllowedWhileLocked } from '@/lib/siteLock';
import { pageRoutes } from '@/routes';

// Every public address the site had before the language came first. Written out, not taken from the code:
// sent emails, search results and other sites link to them, so this list may never get shorter.
const OLD: [string, string][] = [
  ['/om', '/sv/about'], ['/about', '/en/about'],
  ['/gemenskap', '/sv/community'], ['/community', '/en/community'],
  ['/tjanster', '/sv/services'], ['/services', '/en/services'],
  ['/tjanster/x', '/sv/services/x'], ['/services/x', '/en/services/x'],
  ['/blogg', '/sv/blog'], ['/blog', '/en/blog'],
  ['/blogg/x', '/sv/blog/x'], ['/blog/x', '/en/blog/x'],
  ['/kurser', '/sv/courses'], ['/courses', '/en/courses'],
  ['/kurser/x', '/sv/courses/x'], ['/courses/x', '/en/courses/x'],
  ['/utbildare', '/sv/instructors'], ['/instructors', '/en/instructors'],
  ['/utbildare/x', '/sv/instructors/x'], ['/instructors/x', '/en/instructors/x'],
  ['/kontakt', '/sv/contact'], ['/contact', '/en/contact'],
  ['/integritet', '/sv/privacy'], ['/privacy', '/en/privacy'],
  ['/villkor', '/sv/terms'], ['/terms', '/en/terms'],
  ['/tillganglighet', '/sv/accessibility'], ['/accessibility', '/en/accessibility'],
  ['/licens', '/sv/license'], ['/license', '/en/license'],
  ['/sida/x', '/sv/page/x'], ['/page/x', '/en/page/x'],
  ['/kampanj/x', '/sv/campaign/x'], ['/campaign/x', '/en/campaign/x'],
];
/** Pages that never had, and do not get, a language in the address. */
const NEUTRAL = [
  '/login', '/signup', '/admin', '/app', '/app/kurs/x', '/app/course/x', '/app/lektion/x', '/app/lesson/x', '/app/profil', '/app/profile',
  '/avregistrering', '/unsubscribe', '/bekrafta-prenumeration', '/confirm-subscription', '/glomt-losenord', '/forgot-password',
  '/nytt-losenord', '/new-password', '/auth/confirm', '/intyg/x', '/certificate/x', '/forhandsvisning/x', '/preview/x',
];
const site = 'https://school.test';
const visit = (path: string) => middleware(new Request(site + path, { headers: { 'user-agent': 'Mozilla/5.0' } }));
const routes = createRoutesFromElements(pageRoutes);
/** The route that draws an address; the last one, `*`, is the 404 page. */
const drawn = (path: string) => matchRoutes(routes, path)?.at(-1)?.route.path;

describe('old addresses', () => {
  it.each(OLD)('%s gives one permanent redirect to %s', async (from, to) => {
    for (const query of ['', '?code=SPRING&preview=1']) {
      const res = await visit(from + query);
      expect(res?.status).toBe(301);
      expect(res?.headers.get('location')).toBe(site + to + query);
    }
    expect(await visit(to)).toBeUndefined(); // no second redirect
    expect(drawn(to)).not.toBe('*');
    expect(currentPath(`${from}?a=1#b`)).toBe(`${to}?a=1#b`); // links inside the app
  });

  it('a trailing slash and capitals work too, and nothing leads to another site', async () => {
    expect((await visit('/Kurser/x/'))?.headers.get('location')).toBe(`${site}/sv/courses/x`);
    expect((await visit('/om/'))?.headers.get('location')).toBe(`${site}/sv/about`);
    for (const path of ['/blog//evil.example', '/om/..//evil.example', '/page/%2F%2Fevil.example']) {
      const to = (await visit(path))?.headers.get('location');
      if (to) expect(new URL(to).origin, path).toBe(site);
    }
  });

  it('the server is asked for every one of them (Vercel reads the list in middleware.ts without running it)', () => {
    const words = [...OLD_ADDRESS_PARTS.sv, ...OLD_ADDRESS_PARTS.en];
    for (const word of words) expect(config.matcher, word).toContain(`/${word}/:path*`);
    expect(new Set(OLD.map(([from]) => from.split('/')[1]))).toEqual(new Set(words));
  });

  it('the redirects in vercel.json go straight to the new address', () => {
    for (const { destination } of vercel.redirects) {
      expect(currentPath(destination)).toBe(destination);
      expect(drawn(destination), destination).not.toBe('*');
    }
  });

  it.each(NEUTRAL)('%s is left alone', async (path) => {
    expect(await visit(path)).toBeUndefined();
    expect(currentPath(path)).toBe(path);
    expect(addressLang(path)).toBeNull();
    expect(drawn(path)).not.toBe('*');
  });
});

describe('addresses with a language', () => {
  const PAGES = ['home', 'about', 'community', 'services', 'blog', 'courses', 'instructors', 'contact', 'privacy', 'terms', 'accessibility', 'license'];

  it('every page has one in every installed language, and the parts can be told apart', () => {
    for (const lang of INSTALLED_CODES) {
      for (const name of PAGES) {
        const path = route(name, lang);
        expect(drawn(path), path).toBe(name === 'home' ? undefined : name);
        expect(addressLang(path)).toBe(lang);
        expect(pathWithoutLang(path)).toBe(name === 'home' ? '/' : `/${name}`);
        expect(inLanguage(path, 'en')).toBe(route(name, 'en'));
      }
    }
    expect(inLanguage('/app', 'sv')).toBe('/app');
    expect(route('courses', 'xx', 'a')).toBe('/en/courses/a'); // not installed
  });

  it('a language that has been uninstalled is recognised, other unknown addresses are not', () => {
    expect(uninstalledLanguagePath('/xx/courses/a')).toBe('/courses/a');
    for (const path of ['/xx', '/xx/unknown', '/sv/courses', '/om', '/2019/05/a', '/wp-admin/page']) expect(uninstalledLanguagePath(path), path).toBeNull();
  });

  it('a text in a language the site does not offer gets the default language', () => {
    expect(offeredAddressLang('sv', ['sv', 'en'], 'en')).toBe('sv');
    expect(offeredAddressLang('fr', ['sv', 'en'], 'sv')).toBe('sv');
    expect(offeredAddressLang('fr', ['sv', 'en'], 'xx')).toBe('en');
    expect(offeredAddressLang('fr', ['sv'], null)).toBe('sv');
  });

  it('modules and locked mode count old and new addresses alike', () => {
    const off = (id: string) => ({ ...DEFAULT_MODULE_SETTINGS.enabled, [id]: false });
    for (const [id, paths] of Object.entries({
      services: ['/tjanster', '/services/a', '/sv/services', '/en/services/a'], blog: ['/blogg/a', '/sv/blog/a', '/en/blog'],
      courses: ['/kurser', '/sv/courses/a', '/en/instructors/a'], campaigns: ['/kampanj/a', '/sv/campaign/a'], community: ['/gemenskap', '/en/community'],
    })) for (const path of paths) {
      expect(isPathEnabled(off(id), path), path).toBe(false);
      expect(isPathEnabled(DEFAULT_MODULE_SETTINGS.enabled, path), path).toBe(true);
    }
    for (const path of ['/integritet', '/sv/privacy', '/en/terms', '/villkor', '/sv/accessibility', '/licens', '/login', '/app/kurs/x']) expect(isPathAllowedWhileLocked(path), path).toBe(true);
    for (const path of ['/', '/sv', '/en/courses', '/kurser', '/sv/page/x', '/sv/admin']) expect(isPathAllowedWhileLocked(path), path).toBe(false);
  });
});
