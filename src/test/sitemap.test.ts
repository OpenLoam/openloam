import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import handler from '../../api/sitemap';
import { buildSitemapEntries, renderSitemap, type SitemapData } from '../../api/_sitemap';
import { buildRobotsTxt } from '@/lib/robotsTxt';
import { isPathEnabled, moduleForPath } from '@/modules/registry';
import { allEnabled, MODULE_IDS, type ModuleId } from '@/modules/settings';
import { isPathAllowedWhileLocked } from '@/lib/siteLock';
import { createChecks } from '../../scripts/health/lib.mjs';

// A fixed list, so that the test does not depend on which packs there are.
vi.mock('@/i18n/installedLanguages.generated', () => ({
  PACK_LANGUAGES: [{ code: 'sv', name: 'Svenska', locale: 'sv-SE', help: true }],
}));

const ROOT = join(__dirname, '../..');
const T = '2026-12-01T10:00:00+00:00';
const ISO = '2026-12-01T10:00:00.000Z';
const FUTURE = '2999-01-01T00:00:00+00:00';
const PAST = '2020-01-01T00:00:00+00:00';

const page = (over: object) => ({ slug: 'x', lang: 'sv', updated_at: T, system_key: null, campaign_id: null, status: 'published', ...over });

/** What the database holds, including rows that anon can read but that must not be listed. */
function database(): Record<string, Record<string, unknown>[]> {
  return {
    admin_settings: [{ key: 'site_url', value: 'https://school.test/' }],
    courses: [
      { slug: 'open', language: 'sv', updated_at: T, is_published: true, listed: true },
      { slug: 'in-english', language: 'en', updated_at: T, is_published: true, listed: true },
      { slug: 'unlisted', updated_at: T, is_published: true, listed: false },
      { slug: 'draft-course', updated_at: T, is_published: false, listed: true },
    ],
    // The function returns only the pages that are turned on.
    get_instructor_pages: [{ slug: 'ina', language: 'sv', updated_at: T }, { slug: 'otto', language: 'en', updated_at: T }],
    services: [
      { slug: 'both', updated_at: T, is_published: true, title: 'Samtal', title_en: 'Talk', translations: {} },
      { slug: 'swedish', updated_at: T, is_published: true, title: 'Bara svenska', title_en: null, translations: {} },
      { slug: 'draft-service', updated_at: T, is_published: false, title: 'Utkast', title_en: 'Draft', translations: {} },
    ],
    blog_posts: [
      { slug: 'post', lang: 'sv', updated_at: T, published_at: PAST, is_published: true },
      { slug: 'english-post', lang: 'en', updated_at: T, published_at: PAST, is_published: true },
      { slug: 'draft-post', updated_at: T, published_at: null, is_published: false },
    ],
    pages: [
      page({ slug: 'faq' }), page({ slug: 'faq', lang: 'en' }),
      page({ slug: 'only-en', lang: 'en' }),
      page({ slug: 'draft-page', status: 'draft' }),
      page({ slug: 'system-om', system_key: 'om' }),
      page({ slug: 'kampanj-sale', campaign_id: 'c1', lang: 'en' }),
    ],
    campaigns: [
      { id: 'c1', slug: 'sale', updated_at: T, title: 'Rea', title_en: null, translations: {}, status: 'active', ends_at: FUTURE },
      { id: 'c2', slug: 'ended', updated_at: T, title: 'Slut', title_en: null, translations: {}, status: 'active', ends_at: PAST },
      { id: 'c3', slug: 'draft-campaign', updated_at: T, title: 'Utkast', title_en: null, translations: {}, status: 'draft', ends_at: FUTURE },
    ],
  };
}

type Options = { fail?: string; missingColumns?: string[]; rowLimit?: number };

/** A small PostgREST without RLS: only the query's own filters keep rows out. */
function postgrest(db: ReturnType<typeof database>, { fail, missingColumns = [], rowLimit = 1000 }: Options = {}) {
  const requests: { table: string; url: URL; headers: Headers }[] = [];
  const fetchFn = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input instanceof Request ? input.url : input));
    const table = url.pathname.split('/').pop()!;
    requests.push({ table, url, headers: new Headers(init?.headers) });
    const error = (status: number, code: string) => new Response(JSON.stringify({ code, message: code }), { status, headers: { 'content-type': 'application/json' } });
    if (table === fail) return error(500, 'XX000');
    if (!db[table]) return error(404, 'PGRST202');
    const columns = (url.searchParams.get('select') ?? '*').split(',');
    if (columns.some((c) => missingColumns.includes(c))) return error(400, '42703');
    if (table === 'campaigns' && columns.some((c) => c === '*' || c === 'freebie_file_url')) return error(401, '42501');
    let rows = db[table];
    for (const [key, value] of url.searchParams) {
      if (['select', 'order', 'offset', 'limit'].includes(key)) continue;
      const [, op, arg] = /^(eq|gte|in)\.(.*)$/.exec(value)!;
      rows = rows.filter((r) => op === 'eq' ? String(r[key]) === arg
        : op === 'gte' ? Date.parse(String(r[key])) >= Date.parse(arg)
        : arg.slice(1, -1).split(',').includes(String(r[key])));
    }
    const offset = Number(url.searchParams.get('offset') ?? 0);
    const limit = Math.min(Number(url.searchParams.get('limit') ?? rowLimit), rowLimit);
    const slice = rows.slice(offset, offset + limit)
      .map((r) => Object.fromEntries(columns.map((c) => [c, r[c]])));
    return new Response(JSON.stringify(slice), {
      status: 200, headers: { 'content-type': 'application/json', 'content-range': `${offset}-${offset + slice.length - 1}/${rows.length}` },
    });
  };
  vi.stubGlobal('fetch', vi.fn(fetchFn));
  return requests;
}

async function call() {
  const out = { status: 0, body: '', headers: {} as Record<string, string> };
  const res = {
    setHeader(k: string, v: string) { out.headers[k.toLowerCase()] = v; return this; },
    status(code: number) { out.status = code; return this; },
    send(b: string) { out.body = b; return this; },
  };
  await handler({ method: 'GET', headers: {}, query: {} } as never, res as never);
  return out;
}
const locs = (xml: string) => [...xml.matchAll(/<loc>([^<]*)<\/loc>/g)].map((m) => m[1]);
const paths = (xml: string) => locs(xml).map((l) => l.replace('https://school.test', ''));

beforeEach(() => {
  vi.stubEnv('VITE_SITE_URL', 'https://from-env.test');
  vi.stubEnv('VITE_DEMO_MODE', '');
  vi.stubEnv('VITE_DEFAULT_LANGUAGE', 'sv');
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('/sitemap.xml (api/sitemap)', () => {
  it('lists exactly the public pages', async () => {
    postgrest(database());
    const r = await call();
    expect(r.status).toBe(200);
    expect(r.headers['content-type']).toBe('application/xml; charset=utf-8');
    expect(r.headers['cache-control']).toBe('s-maxage=900, stale-while-revalidate=3600');
    expect(paths(r.body)).toEqual([
      ...['', '/services', '/courses', '/instructors', '/blog', '/community', '/about', '/contact', '/privacy', '/terms', '/accessibility', '/license']
        .flatMap((path) => [`/sv${path}`, `/en${path}`]),
      '/sv/courses/open', '/en/courses/in-english', '/sv/instructors/ina', '/en/instructors/otto', '/sv/blog/post', '/en/blog/english-post',
      '/sv/services/both', '/en/services/both', '/sv/services/swedish',
      '/sv/page/faq', '/en/page/faq', '/en/page/only-en', '/sv/campaign/sale', '/en/campaign/sale',
    ]);
  });

  it('is valid XML with language alternatives and dates', async () => {
    postgrest(database());
    const doc = new DOMParser().parseFromString((await call()).body, 'application/xml');
    expect(doc.querySelector('parsererror')).toBeNull();
    const entry = (path: string) => [...doc.querySelectorAll('url')].find((u) => u.querySelector('loc')!.textContent === `https://school.test${path}`)!;
    const alternates = (path: string) => [...entry(path).getElementsByTagName('xhtml:link')].map((l) => [l.getAttribute('hreflang'), l.getAttribute('href')]);
    const faq = [['sv', 'https://school.test/sv/page/faq'], ['en', 'https://school.test/en/page/faq'], ['x-default', 'https://school.test/sv/page/faq']];
    expect(alternates('/sv/page/faq')).toEqual(faq);
    expect(alternates('/en/page/faq')).toEqual(faq);
    expect(alternates('/sv/courses/open')).toEqual([]);
    expect(alternates('/sv/services/swedish')).toEqual([]);
    expect(entry('/sv/courses/open').querySelector('lastmod')!.textContent).toBe(ISO);
    expect(entry('/sv/about').querySelector('lastmod')!.textContent).toBe(ISO);
    expect(entry('/en/about').querySelector('lastmod')).toBeNull(); // no English block version: the date is not known
    expect(entry('/sv').querySelector('lastmod')).toBeNull();
    // Readers of other languages get `/`, which finds theirs.
    expect(alternates('/en')).toEqual([['sv', 'https://school.test/sv'], ['en', 'https://school.test/en'], ['x-default', 'https://school.test/']]);
  });

  it('a text in a language that is not offered has its address in the default language', async () => {
    const db = database();
    db.admin_settings.push({ key: 'languages', value: '{"v":1,"enabled":["en"]}' }, { key: 'default_language', value: 'en' });
    postgrest(db);
    const found = paths((await call()).body);
    expect(found.filter((x) => !x.startsWith('/en'))).toEqual([]);
    expect(found).toEqual(expect.arrayContaining(['/en/courses/open', '/en/blog/post', '/en/page/faq']));
  });

  it('uses only the public key', async () => {
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'service-key');
    const requests = postgrest(database());
    await call();
    expect(requests.length).toBeGreaterThan(5);
    for (const { headers } of requests) expect(headers.get('apikey')).toBe('test-anon-key');
  });

  it('takes the address from the settings, else VITE_SITE_URL, and never invents one', async () => {
    postgrest(database());
    expect(locs((await call()).body)[1]).toBe('https://school.test/en');
    postgrest({ ...database(), admin_settings: [] });
    expect(locs((await call()).body)[1]).toBe('https://from-env.test/en');
    postgrest({ ...database(), admin_settings: [{ key: 'site_url', value: 'www.school.test' }] });
    expect(locs((await call()).body)[1]).toBe('https://from-env.test/en');
    vi.stubEnv('VITE_SITE_URL', '');
    vi.spyOn(console, 'error').mockImplementation(() => {});
    postgrest({ ...database(), admin_settings: [] });
    expect(await call()).toMatchObject({ status: 500, headers: { 'cache-control': 'no-store' } });
  });

  it('answers 503 without a cache when the site is locked, and reads nothing more', async () => {
    const db = database();
    db.admin_settings.push({ key: 'site_lock', value: JSON.stringify({ v: 1, enabled: true }) });
    const requests = postgrest(db);
    const r = await call();
    expect(r.status).toBe(503);
    expect(r.headers['cache-control']).toBe('no-store');
    expect(r.body).not.toContain('school');
    expect(requests.map((q) => q.table)).toEqual(['admin_settings']);
  });

  it('has no sitemap in demo mode', async () => {
    vi.stubEnv('VITE_DEMO_MODE', 'true');
    const requests = postgrest(database());
    expect(await call()).toMatchObject({ status: 404, headers: { 'x-robots-tag': 'noindex, nofollow', 'cache-control': 'no-store' } });
    expect(requests).toEqual([]);
  });

  it.each(['admin_settings', 'courses', 'services', 'blog_posts', 'pages', 'campaigns'])(
    'a failed read of %s gives 500 without a cache, never a partial sitemap', async (fail) => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      postgrest(database(), { fail });
      const r = await call();
      expect(r.status).toBe(500);
      expect(r.headers['cache-control']).toBe('no-store');
      expect(r.body).not.toContain('<loc>');
    });

  it('fetches every row when the database cuts its responses', async () => {
    const db = database();
    db.blog_posts = Array.from({ length: 2345 }, (_, i) => ({ slug: `p${i}`, lang: 'sv', updated_at: T, published_at: T, is_published: true }));
    for (const rowLimit of [1000, 400]) {
      postgrest(db, { rowLimit });
      const posts = paths((await call()).body).filter((p) => p.startsWith('/sv/blog/'));
      expect(new Set(posts).size).toBe(2345);
    }
  });

  it('works before the migration that adds the column translations', async () => {
    postgrest(database(), { missingColumns: ['translations'] });
    const r = await call();
    expect(r.status).toBe(200);
    expect(paths(r.body)).toEqual(expect.arrayContaining(['/sv/services/both', '/sv/campaign/sale']));
  });
});

describe('instructor pages in the sitemap', () => {
  it('lists each page once, in its own language, and the list in every language', async () => {
    postgrest(database());
    const found = paths((await call()).body);
    expect(found).toEqual(expect.arrayContaining(['/sv/instructors', '/en/instructors', '/sv/instructors/ina', '/en/instructors/otto']));
    expect(found).not.toContain('/en/instructors/ina');
    expect(found).not.toContain('/sv/instructors/otto');
  });

  it('lists one address per language the text is in, if the site offers it', async () => {
    const db = database();
    db.get_instructor_pages[0].bio_translations = { en: 'Hello', de: 'Hallo' };
    postgrest(db);
    const { body } = await call();
    expect(paths(body).filter((p) => p.includes('/instructors/'))).toEqual(['/sv/instructors/ina', '/en/instructors/ina', '/en/instructors/otto']);
    expect(body).toContain('hreflang="en" href="https://school.test/en/instructors/ina"');
  });

  it('works before the migration that adds more languages', async () => {
    postgrest(database(), { missingColumns: ['bio_translations'] });
    const r = await call();
    expect(r.status).toBe(200);
    expect(paths(r.body)).toContain('/sv/instructors/ina');
  });

  it('has no list when no instructor has turned on a page, which is then a 404', () => {
    expect(buildSitemapEntries(data({ instructors: [] })).some((e) => /instructors/.test(e.path))).toBe(false);
  });

  it('works before the migration that adds the instructor pages', async () => {
    const db = database();
    delete db.get_instructor_pages;
    postgrest(db);
    const r = await call();
    expect(r.status).toBe(200);
    expect(paths(r.body)).toContain('/sv/courses/open');
    expect(r.body).not.toContain('instructors');
  });
});

const data = (over: Partial<SitemapData> = {}): SitemapData => ({
  languages: ['sv', 'en'], siteDefault: 'sv', modules: allEnabled(),
  courses: [{ slug: 'a', language: 'sv' }], instructors: [{ slug: 'i', language: 'sv' }], services: [{ slug: 'a', title: 'A', title_en: 'A' }], posts: [{ slug: 'a', lang: 'sv' }],
  pages: [{ slug: 'a', lang: 'sv', system_key: null, campaign_id: null }], campaigns: [{ id: '1', slug: 'a', title: 'A', title_en: 'A' }],
  ...over,
});

describe('the content of the sitemap', () => {
  it.each(MODULE_IDS)('leaves out every page of the module %s when it is off, and only those', (id: ModuleId) => {
    const all = buildSitemapEntries(data()).map((e) => e.path);
    const modules = { ...allEnabled(), [id]: false };
    const left = buildSitemapEntries(data({ modules })).map((e) => e.path);
    expect(left).toEqual(all.filter((p) => isPathEnabled(modules, p)));
    expect(all.some((p) => moduleForPath(p) === id)).toBe(['courses', 'services', 'blog', 'community', 'campaigns'].includes(id));
  });

  it('never lists admin, signed-in, account or preview pages', () => {
    for (const { path } of buildSitemapEntries(data())) {
      expect(path).not.toMatch(/^(?:\/(?:sv|en))?\/(admin|app|login|signup|auth|forhandsvisning|preview|intyg|certificate|avregistrering|unsubscribe)(\/|$)/);
      expect(path).not.toContain('/system-');
      if (isPathAllowedWhileLocked(path)) expect(path).toMatch(/privacy|terms|accessibility|license/);
    }
  });

  it('follows the languages the site offers', () => {
    for (const languages of [['sv'], ['en'], ['sv', 'en']]) {
      const found = buildSitemapEntries(data({ languages, siteDefault: languages[0] })).map((e) => e.path);
      expect([...new Set(found.map((x) => x.split('/')[1]))].sort()).toEqual([...languages].sort());
    }
  });

  it('escapes addresses in the XML and in the URL', () => {
    const entries = buildSitemapEntries(data({ courses: [{ slug: 'å&b <c>?', language: 'sv' }] }));
    const xml = renderSitemap('https://x.test/a&b', entries);
    expect(xml).toContain('<loc>https://x.test/a&amp;b/sv/courses/%C3%A5%26b%20%3Cc%3E%3F</loc>');
    expect(new DOMParser().parseFromString(xml, 'application/xml').querySelector('parsererror')).toBeNull();
  });

  it('skips dates that cannot be read', () => {
    const entries = buildSitemapEntries(data({ courses: [{ slug: 'a', language: 'sv', updated_at: 'nonsense' }] }));
    expect(entries.find((e) => e.path === '/sv/courses/a')).toEqual({ path: '/sv/courses/a' });
  });
});

describe('running in Node on Vercel', () => {
  // Imports that are left after compilation (not `import type`), as in `from './x.js'`.
  const runtimeImports = (file: string) => [...readFileSync(file, 'utf8')
    .matchAll(/^(?:import|export)\s+(?!type\b)(?:[^;'"]*?\sfrom\s+)?['"]([^'"]+)['"]/gm)].map((m) => m[1]);

  it('every module the functions load is found by Node', () => {
    const seen = new Set<string>();
    const queue = [...['sitemap', 'rss', 'og', 'discord-post'].map((name) => join(ROOT, `api/${name}.ts`)), join(ROOT, 'middleware.ts')];
    while (queue.length) {
      const file = queue.pop()!;
      if (seen.has(file)) continue;
      seen.add(file);
      for (const spec of runtimeImports(file)) {
        const where = `${relative(ROOT, file)} imports ${spec}`;
        if (!spec.startsWith('.')) { expect(spec, where).toBe('@supabase/supabase-js'); continue; }
        expect(spec, where).toMatch(/\.js$/);
        const source = resolve(dirname(file), spec.replace(/\.js$/, '.ts'));
        expect(existsSync(source), where).toBe(true);
        queue.push(source);
      }
      // Vercel's build knows neither Vite's variables nor the alias, not even for types.
      expect(readFileSync(file, 'utf8'), file).not.toMatch(/import\.meta\.env|from '@\//);
    }
    expect(seen.size).toBeGreaterThan(6);
  });

  it('vercel.json sends /sitemap.xml to the function before the app', () => {
    const { rewrites } = JSON.parse(readFileSync(join(ROOT, 'vercel.json'), 'utf8'));
    expect(rewrites[0]).toEqual({ source: '/sitemap.xml', destination: '/api/sitemap' });
    expect(existsSync(join(ROOT, 'public/sitemap.xml'))).toBe(false); // a static file would win over the function
    expect(existsSync(join(ROOT, 'public/robots.txt'))).toBe(false);
  });
});

describe('robots.txt', () => {
  it('mentions the sitemap at the address of the installation', () => {
    expect(buildRobotsTxt({ VITE_SITE_URL: 'https://school.test/' })).toBe('User-agent: *\nAllow: /\n\nSitemap: https://school.test/sitemap.xml\n');
  });
  it.each([{}, { VITE_SITE_URL: 'school.test' }, { VITE_SITE_URL: 'https://a.test\nDisallow: /' }, { VITE_SITE_URL: 'https://demo.test', VITE_DEMO_MODE: 'true' }])(
    'leaves the line out without a usable address and in demo mode', (env) => {
      expect(buildRobotsTxt(env)).toBe('User-agent: *\nAllow: /\n');
    });
});

describe('the health check of the sitemap', () => {
  const XML = '<urlset xmlns="x"><url><loc>https://s.test/</loc></url></urlset>';
  const ROBOTS = 'User-agent: *\nAllow: /\n\nSitemap: https://s.test/sitemap.xml\n';
  async function check(sitemap: [number, string], robots: [number, string] = [200, ROBOTS]) {
    vi.stubGlobal('fetch', async (url: string) => {
      const [status, body] = url.endsWith('/sitemap.xml') ? sitemap : url.endsWith('/robots.txt') ? robots : [200, 'ok'];
      return new Response(body, { status });
    });
    const out: Record<string, string> = {};
    const note = (status: string) => (_section: string, name: string) => { out[name] = status; };
    await createChecks({ env: { SITE_URL: 'https://s.test', SUPABASE_URL: 'https://db.test', SUPABASE_ANON_KEY: 'k' }, ok: note('ok'), fail: note('fail'), warn: note('warn') }).checkSite();
    return [out['/sitemap.xml'], out['/robots.txt']];
  }

  it('tells a sitemap from the app page', async () => {
    expect(await check([200, XML])).toEqual(['ok', 'ok']);
    expect(await check([200, '<!doctype html><div id="root"></div>'])).toEqual(['fail', 'ok']);
    expect(await check([500, 'Internal server error'])).toEqual(['fail', 'ok']);
    expect(await check([503, 'Service unavailable'])).toEqual(['ok', 'ok']);
    expect(await check([404, 'No sitemap in demo mode'])).toEqual(['ok', undefined]);
    expect(await check([404, 'NOT_FOUND'])).toEqual(['fail', 'ok']);
  });

  it('warns when robots.txt does not mention the sitemap of this site', async () => {
    expect(await check([200, XML], [200, 'User-agent: *\nAllow: /\n'])).toEqual(['ok', 'warn']);
    expect(await check([200, XML], [200, 'Sitemap: https://other.test/sitemap.xml'])).toEqual(['ok', 'warn']);
    expect(await check([200, XML], [500, ''])).toEqual(['ok', 'fail']);
  });
});
