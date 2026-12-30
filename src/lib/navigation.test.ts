import { describe, it, expect } from 'vitest';
import {
  blockPageSlug, blockPageTarget, DEFAULT_NAVIGATION, navItemLabel, parseNavigation, resolveNavigation, sanitizeHref, sanitizeHrefOr,
  ownPageSlugs, serializeNavigation, type NavItem, type Navigation, type ResolveContext,
} from './navigation';
import { BUILTIN_NAV_PAGES } from './navPages';
import { allEnabled } from '@/modules/settings';
import svNav from '../../language-packs/sv/locales/nav.json';
import enNav from '@/i18n/locales/en/nav.json';

const ctx = (over: Partial<ResolveContext> = {}): ResolveContext => {
  const lang = over.lang ?? 'sv';
  const dict = (lang === 'en' ? enNav : svNav) as Record<string, string>;
  return { lang, pages: BUILTIN_NAV_PAGES, enabled: allEnabled(), tNav: (k) => dict[k] ?? k, ...over };
};
const label = (sv = '', en = '') => ({ sv, en });

describe('sanitizeHref', () => {
  it('accepts internal paths and https', () => {
    expect(sanitizeHref('/sv/contact')).toEqual({ href: '/sv/contact', external: false });
    expect(sanitizeHref('  /sv/blog/x?y=1#z ')).toEqual({ href: '/sv/blog/x?y=1#z', external: false });
    expect(sanitizeHref('https://example.com/a')).toEqual({ href: 'https://example.com/a', external: true });
    expect(sanitizeHref('HTTPS://Example.com')).toEqual({ href: 'HTTPS://Example.com', external: true });
  });

  it('rejects dangerous and invalid values', () => {
    for (const bad of [
      '', '   ', null, undefined, 'javascript:alert(1)', 'JaVaScRiPt:alert(1)', 'http://example.com',
      'data:text/html,x', 'kontakt', '//evil.com', '/\\evil.com', 'https:///x', 'https://\\evil.com',
      '/a b', '/"><script>', 'mailto:a@b.test', 'https://' + 'a'.repeat(600),
    ]) {
      expect(sanitizeHref(bad as string)).toBeNull();
    }
  });

  it('falls back like the menu CTA', () => {
    expect(sanitizeHrefOr('javascript:x', '/sv/contact')).toEqual({ href: '/sv/contact', external: false });
    expect(sanitizeHrefOr('', '/sv/contact')).toEqual({ href: '/sv/contact', external: false });
    expect(sanitizeHrefOr('https://cal.com/x', '/sv/contact')).toEqual({ href: 'https://cal.com/x', external: true });
  });
});

describe('parseNavigation', () => {
  it('gives the default menu for empty, broken or unknown version', () => {
    for (const raw of [null, undefined, '', '{inte json', 'null', '42', '[]',
      JSON.stringify({ v: 2, items: [] }), JSON.stringify({ v: 1 }), JSON.stringify({ v: 1, items: {} })]) {
      expect(parseNavigation(raw)).toEqual(DEFAULT_NAVIGATION);
    }
  });

  it('respects an explicitly empty menu', () => {
    expect(parseNavigation(JSON.stringify({ v: 1, items: [] }))).toEqual({ v: 1, items: [] });
  });

  it('removes invalid menu items but keeps valid ones', () => {
    const nav = parseNavigation(JSON.stringify({
      v: 1,
      items: [
        null, 'x', { type: 'okänd', target: 'a' }, { type: 'page', target: '' },
        { type: 'module', target: 'finnsinte' }, { type: 'campaign', target: '../x' },
        { type: 'external', target: 'javascript:alert(1)' },
        { type: 'external', target: 'https://ok.se', label: { sv: ' Extern ', en: 5 } },
        { type: 'page', target: 'about' },
      ],
    }));
    expect(nav.items).toEqual([
      { type: 'external', target: 'https://ok.se', label: label('Extern', '') },
      { type: 'page', target: 'about', label: label() },
    ]);
  });

  it('cuts off the third level and truncates long labels', () => {
    const nav = parseNavigation(JSON.stringify({
      v: 1,
      items: [{
        type: 'page', target: 'about', label: { sv: 'x'.repeat(200) },
        children: [{ type: 'page', target: 'contact', children: [{ type: 'page', target: 'home' }] }, { type: 'nej' }],
      }],
    }));
    expect(nav.items[0].label.sv).toHaveLength(60);
    expect(nav.items[0].children).toEqual([{ type: 'page', target: 'contact', label: label() }]);
  });

  it('round trip through serializeNavigation', () => {
    const nav: Navigation = {
      v: 1,
      items: [{ type: 'campaign', target: 'var-2026', label: label('Vår', 'Spring'),
        children: [{ type: 'external', target: '/sv/blog/x', label: label('X', '') }] }],
    };
    expect(parseNavigation(serializeNavigation(nav))).toEqual(nav);
  });
});

describe('resolveNavigation', () => {
  it('the default menu is exactly today\'s menu (sv and en)', () => {
    const pick = (l: { label: string; href: string }) => [l.label, l.href];
    expect(resolveNavigation(DEFAULT_NAVIGATION, ctx()).map(pick)).toEqual([
      ['Tjänster', '/sv/services'], ['Kurser', '/sv/courses'], ['Blogg', '/sv/blog'], ['Gemenskap', '/sv/community'], ['Om', '/sv/about'],
    ]);
    expect(resolveNavigation(DEFAULT_NAVIGATION, ctx({ lang: 'en' })).map(pick)).toEqual([
      ['Services', '/en/services'], ['Courses', '/en/courses'], ['Blog', '/en/blog'], ['Community', '/en/community'], ['About', '/en/about'],
    ]);
  });

  it('hides menu items for disabled modules, also via custom links and campaigns', () => {
    const enabled = { ...allEnabled(), blog: false, community: false, campaigns: false };
    const nav: Navigation = {
      v: 1,
      items: [
        ...DEFAULT_NAVIGATION.items,
        { type: 'external', target: '/sv/blog/inlagg', label: label('Inlägg') },
        { type: 'campaign', target: 'var', label: label('Vår') },
      ],
    };
    expect(resolveNavigation(nav, ctx({ enabled })).map((l) => l.href)).toEqual(['/sv/services', '/sv/courses', '/sv/about']);
  });

  it('moves up children when the parent is hidden', () => {
    const nav: Navigation = {
      v: 1,
      items: [{ type: 'module', target: 'blog', label: label(),
        children: [{ type: 'page', target: 'contact', label: label() }] }],
    };
    const on = resolveNavigation(nav, ctx());
    expect(on).toHaveLength(1);
    expect(on[0].children.map((c) => c.label)).toEqual(['Kontakt']);
    const off = resolveNavigation(nav, ctx({ enabled: { ...allEnabled(), blog: false } }));
    expect(off.map((l) => [l.label, l.children.length])).toEqual([['Kontakt', 0]]);
  });

  it('label: the language, otherwise built-in name, otherwise sv', () => {
    const nav: Navigation = {
      v: 1,
      items: [
        { type: 'page', target: 'about', label: label('Om oss') },
        { type: 'external', target: 'https://x.se', label: label('Butik') },
        { type: 'campaign', target: 'host', label: label('', 'Autumn') },
      ],
    };
    expect(resolveNavigation(nav, ctx()).map((l) => l.label)).toEqual(['Om oss', 'Butik', 'Autumn']);
    expect(resolveNavigation(nav, ctx({ lang: 'en' })).map((l) => [l.label, l.href, l.external])).toEqual([
      ['About', '/en/about', false], ['Butik', 'https://x.se', true], ['Autumn', '/en/campaign/host', false],
    ]);
  });

  it('hides pages that do not exist in the page list', () => {
    const nav: Navigation = { v: 1, items: [{ type: 'page', target: 'gone', label: label('X') }] };
    expect(resolveNavigation(nav, ctx())).toEqual([]);
  });
});

describe('own pages in the menu', () => {
  const ctx = (lang: string) => ({ lang, pages: [], enabled: allEnabled(), tNav: (k: string) => k });
  const own = (target: string, label = { sv: '', en: '' }) => parseNavigation(JSON.stringify({ v: 1, items: [{ type: 'page', target, label }] }));

  it('get their address from the target, in the visitor\'s language', () => {
    const nav = own(blockPageTarget('more-about'), { sv: 'Mer', en: '' });
    expect(resolveNavigation(nav, ctx('sv'))[0]).toMatchObject({ href: '/sv/page/more-about', label: 'Mer', external: false });
    expect(resolveNavigation(nav, ctx('en'))[0]).toMatchObject({ href: '/en/page/more-about', label: 'Mer' });
    expect(resolveNavigation(own(blockPageTarget('more-about')), ctx('en'))[0].label).toBe('more about');
  });

  it('are left out when the target is not a slug', () => {
    expect(resolveNavigation(own('block:../admin'), ctx('sv'))).toEqual([]);
    expect(blockPageSlug('about')).toBeNull();
  });
});

describe('labels in more languages', () => {
  const ctx = (lang: string) => ({ lang, pages: [], enabled: {} as never, tNav: (k: string) => k });
  const labels = (label: Record<string, unknown>) => parseNavigation(JSON.stringify({ v: 1, items: [{ type: 'external', target: 'https://example.com', label }] })).items[0].label;
  const shown = (label: Record<string, string>, lang: string) => navItemLabel({ type: 'external', target: 'https://example.com', label: { sv: '', en: '', ...label } }, ctx(lang));

  it('keeps every language code, also of one that is not installed, and nothing else', () => {
    expect(labels({ sv: 'A', es: ' Hola ', nl: 'Hoi', de: '', __proto__x: 'x', spanish: 'x', fr: 3 })).toEqual({ sv: 'A', en: '', es: 'Hola', nl: 'Hoi' });
  });

  it('shows the own language, then English, then Swedish, then what there is', () => {
    expect(shown({ es: 'Hola', en: 'Hi', sv: 'Hej' }, 'es')).toBe('Hola');
    expect(shown({ en: 'Hi', sv: 'Hej' }, 'es')).toBe('Hi');
    expect(shown({ en: 'Hi', sv: 'Hej' }, 'sv')).toBe('Hej');
    expect(shown({ sv: 'Hej' }, 'es')).toBe('Hej');
    expect(shown({ nl: 'Hoi' }, 'es')).toBe('Hoi');
  });
});

describe('own pages that are not published', () => {
  const page = (slug: string, children?: string[]): NavItem => ({
    type: 'page', target: `block:${slug}`, label: { sv: '', en: slug },
    ...(children ? { children: children.map((c) => page(c)) } : {}),
  });

  it('are hidden, their sub-items move up, and an unknown one is shown', () => {
    const nav: Navigation = { v: 1, items: [page('draft', ['open', 'gone']), page('open', ['draft']), page('constructor')] };
    const links = resolveNavigation(nav, { ...ctx({ lang: 'en' }), menuPages: { open: true, draft: false, gone: false } });
    expect(links.map((l) => [l.label, l.children.length])).toEqual([['open', 0], ['open', 0], ['constructor', 0]]);
    expect(ownPageSlugs(nav)).toEqual(['constructor', 'draft', 'gone', 'open']);
  });
});
