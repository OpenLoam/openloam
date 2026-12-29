import { describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({ calls: [] as [number, number][], total: 0 }));
vi.mock('@/integrations/supabase/client', () => {
  const chain = {
    select: () => chain, order: () => chain,
    range: async (from: number, to: number) => {
      db.calls.push([from, to]);
      const n = Math.max(0, Math.min(to + 1, db.total) - from);
      return { data: Array.from({ length: n }, (_, i) => ({ slug: `post-${from + i}`, title: 'Post', lang: 'en', is_published: true })), error: null };
    },
  };
  return { supabase: { from: () => chain } };
});

import { checkLink, fetchLinkTargets, onlyInOtherLanguage, pageTargets, parseLink, targetPath, targetTitle, type LinkTarget } from './linkTargets';

const SITE = 'https://site.example';
const on = () => true;

describe('parseLink', () => {
  it.each([
    ['/', 'builtin', 'start'],
    ['/sv/about', 'builtin', 'om'],
    ['/en/about', 'builtin', 'om'],
    ['/en/courses', 'builtin', 'kurser'],
    ['/sv/courses/garden?x=1#price', 'course', 'garden'],
    ['/en/courses/garden/', 'course', 'garden'],
    ['/sv/services/talk', 'service', 'talk'],
    ['/en/blog/hello', 'post', 'hello'],
    ['/sv/page/more', 'page', 'more'],
    ['/en/page/more', 'page', 'more'],
    ['/sv/campaign/spring', 'campaign', 'spring'],
    ['/sv/courses/trädgård', 'course', 'trädgård'],
    ['/sv/courses/tr%C3%A4dg%C3%A5rd', 'course', 'trädgård'],
    [`${SITE}/en/courses/trädgård`, 'course', 'trädgård'],
    ['/sv/courses/100%', 'course', '100%'],
    [`${SITE}/en/campaign/spring`, 'campaign', 'spring'],
  ])('%s is %s %s', (href, group, id) => {
    expect(parseLink(href, SITE)).toMatchObject({ group, id });
  });

  it.each(['', 'kurser/x', 'mailto:a@b.test', 'http://site.example/sv/about', 'https://other.example/sv/about', '//evil.example/om',
    '/login', '/app/course/x', '/some/old-address', '/sv/page/system-om', '/en/page/kampanj-spring'])('%s is not one of the pages', (href) => {
    expect(parseLink(href, SITE)).toBeNull();
  });
});

describe('own pages', () => {
  const pages = pageTargets([
    { slug: 'more', lang: 'sv', title: 'Mer', status: 'draft' },
    { slug: 'more', lang: 'en', title: 'More', status: 'published' },
    { slug: 'plan', lang: 'sv', title: 'Plan', status: 'draft' },
  ]);

  it('the versions share an address, which works as soon as one of them is published', () => {
    expect(pages.map((p) => [p.id, p.state])).toEqual([['more', 'public'], ['plan', 'draft']]);
    expect(targetTitle(pages[0], 'sv')).toBe('Mer');
    expect(onlyInOtherLanguage(pages[0], 'sv')).toBeNull();
    expect(onlyInOtherLanguage(pages[1], 'en')).toBe('sv');
  });

  it('gives the address in the language of the page being edited', () => {
    expect([targetPath(pages[0], 'sv'), targetPath(pages[0], 'en')]).toEqual(['/sv/page/more', '/en/page/more']);
    expect(targetPath({ group: 'post', id: 'x' }, 'en')).toBe('/en/blog/x');
    expect(targetPath({ group: 'builtin', id: 'om' }, 'sv')).toBe('/sv/about');
  });
});

describe('checkLink', () => {
  const list: LinkTarget[] = [
    { group: 'course', id: 'open', titles: { en: 'Open' }, state: 'public' },
    { group: 'course', id: 'draft', titles: { en: 'Draft' }, state: 'draft' },
  ];
  const check = (href: string, targets: LinkTarget[] | undefined = list, enabled = on) => checkLink(parseLink(href)!, targets, enabled).problem;

  it('tells drafts, deleted pages and modules that are off apart', () => {
    expect(check('/en/courses/open')).toBeNull();
    expect(check('/en/courses/draft')).toBe('draft');
    expect(check('/en/courses/gone')).toBe('missing');
    expect(check('/en/courses/open', list, () => false)).toBe('moduleOff');
    expect(check('/en/courses', undefined, () => false)).toBe('moduleOff');
    expect(check('/en/contact', undefined)).toBeNull();
  });

  it('says nothing about a page while the list is not known', () => {
    expect(checkLink(parseLink('/en/courses/gone')!, undefined, on)).toMatchObject({ target: null, problem: null });
  });
});

it('reads more than the 1,000 rows the API gives at a time', async () => {
  db.total = 1500;
  expect(await fetchLinkTargets.post()).toHaveLength(1500);
  expect(db.calls).toEqual([[0, 999], [1000, 1999]]);
});
