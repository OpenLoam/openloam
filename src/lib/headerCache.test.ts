import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HEADER_CACHE_KEY, parseHeaderCache, writeHeaderCache, type HeaderContent } from './headerCache';
import { DEFAULT_NAVIGATION, resolveNavigation, sanitizeHrefOr } from './navigation';
import { allEnabled } from '@/modules/settings';

const content = (): HeaderContent => ({
  navigation: { v: 1, items: [{ type: 'page', target: 'about', label: { sv: 'Lärande', en: 'Learning' } }] },
  enabled: { ...allEnabled(), blog: false },
  menuPages: { more: true, plan: false },
  settings: { siteName: 'Site', logoUrl: 'https://cdn.example/logo.png', navCtaEnabled: false, navCtaLabels: { en: 'Contact', sv: 'Kontakt' }, navCtaHref: '/sv/contact' },
  design: { style: 'dark', layout: 'logoCenter', linkStyle: 'pill' },
});
const stored = () => localStorage.getItem(HEADER_CACHE_KEY);
const read = () => parseHeaderCache(stored());

beforeEach(() => localStorage.clear());
afterEach(() => vi.restoreAllMocks());

describe('header cache', () => {
  it('gives back what was written', () => {
    writeHeaderCache(content());
    expect(read()).toMatchObject(content());
  });

  it('replaces only the given part', () => {
    writeHeaderCache(content());
    writeHeaderCache({ navigation: { v: 1, items: [] } });
    expect(read()).toMatchObject({ ...content(), navigation: { v: 1, items: [] } });
  });

  it('tells a site with the built-in menu from a site that is not cached', () => {
    expect(read().navigation).toBeUndefined();
    writeHeaderCache({ navigation: DEFAULT_NAVIGATION });
    expect(read().navigation).toEqual(DEFAULT_NAVIGATION);
  });

  it('stores only the listed fields', () => {
    const c = content();
    writeHeaderCache({
      ...c,
      settings: { ...c.settings, ownerName: 'Kim', contactEmail: 'kim@example.com' } as HeaderContent['settings'],
      design: { ...c.design, secret: 'x' } as HeaderContent['design'],
      user: { email: 'kim@example.com' },
    } as Partial<HeaderContent>);
    const saved = JSON.parse(stored()!);
    expect(Object.keys(saved).sort()).toEqual(['design', 'menuPages', 'modules', 'navigation', 'settings', 'v']);
    expect(Object.keys(saved.settings).sort()).toEqual(['logoUrl', 'navCtaEnabled', 'navCtaHref', 'navCtaLabels', 'siteName']);
    expect(Object.keys(saved.design).sort()).toEqual(['layout', 'linkStyle', 'style']);
    expect(stored()).not.toMatch(/kim|secret/i);
  });

  it.each([
    null, '', '{', 'null', '1', '"x"', '[]', '{}', '{"v":2,"navigation":"{}"}',
    '{"v":1,"navigation":"{broken","modules":"[]","settings":[],"design":"dark"}',
    '{"v":1,"navigation":{"v":1,"items":[]},"modules":null,"settings":null,"design":null}',
  ])('counts %s as nothing cached', (raw) => {
    expect(parseHeaderCache(raw)).toEqual({});
  });

  it('keeps the usable parts of a damaged cache', () => {
    const c = parseHeaderCache(JSON.stringify({
      v: 1, navigation: '{broken',
      settings: { siteName: { a: 1 }, logoUrl: 5, navCtaEnabled: 'no', navCtaLabels: '{', navCtaHref: 'x'.repeat(5000) },
      design: { style: 'neon', layout: '<script>', linkStyle: 7 },
    }));
    expect(c.navigation).toBeUndefined();
    expect(c.settings).toMatchObject({ siteName: '', logoUrl: '', navCtaEnabled: true, navCtaHref: '' });
    expect(c.design).toEqual({ style: 'light' });
  });

  it('gives a tampered link no way past the sanitising', () => {
    const items = ['javascript:alert(1)', '//evil.example', '/\\evil.example', 'data:text/html,x', 'http://evil.example']
      .map((target) => ({ type: 'external', target, label: { sv: 'x', en: 'x' } }));
    const c = parseHeaderCache(JSON.stringify({
      v: 1, navigation: JSON.stringify({ v: 1, items }), settings: { navCtaHref: 'javascript:alert(1)' },
    }));
    expect(resolveNavigation(c.navigation!, { lang: 'en', pages: [], enabled: allEnabled(), tNav: (k) => k })).toEqual([]);
    expect(sanitizeHrefOr(c.settings!.navCtaHref, '/en/contact').href).toBe('/en/contact');
  });

  it('tolerates storage that is full or switched off', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new DOMException('full', 'QuotaExceededError'); });
    expect(() => writeHeaderCache(content())).not.toThrow();
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new DOMException('off', 'SecurityError'); });
    expect(() => writeHeaderCache(content())).not.toThrow();
  });
});
