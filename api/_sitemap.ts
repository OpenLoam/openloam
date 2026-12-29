// What the sitemap contains and its XML. Pure: the rows are fetched by api/sitemap.ts.
// Everything imported from src/ here runs in Node: relative imports with `.js` all the way down
// (checked by src/test/sitemap.test.ts).
import { pageVersion } from '../src/lib/languages.js';
import { offeredAddressLang, pathWithoutLang, route } from '../src/lib/routes.js';
import { blockPagePath, campaignPath } from '../src/lib/blocks/paths.js';
import { titleLanguages, type TitleRow } from '../src/lib/shownLanguage.js';
import { SYSTEM_PAGES, SYSTEM_PAGE_KEYS, systemPageSlug, type SystemPageKey } from '../src/lib/blocks/systemPages.js';
import type { ModuleId } from '../src/modules/settings.js';

/** The protocol's limit for one file. */
export const MAX_URLS = 50_000;

type Dated = { updated_at?: string | null };
export type SlugRow = Dated & { slug: string };
export type CourseRow = SlugRow & { language: string };
export type PostRow = SlugRow & { lang: string; published_at?: string | null };
export type TextRow = SlugRow & TitleRow;
export type CampaignRow = TextRow & { id: string };
export type PageRow = SlugRow & { lang: string; system_key: string | null; campaign_id: string | null };

/** An instructor's page that is turned on. */
export type InstructorRow = SlugRow & {
  language: string;
  /** The text in other languages; missing before migration 20261229130000. */
  bio_translations?: Record<string, unknown> | null;
};

export type SitemapData = {
  /** The languages the site offers. */
  languages: readonly string[];
  /** The site's default language: for what is written in a language it does not offer, and for `x-default`. */
  siteDefault: string;
  modules: Record<ModuleId, boolean>;
  /** Published and listed. */
  courses: CourseRow[];
  /** Turned on by the instructor. */
  instructors: InstructorRow[];
  /** Published. */
  services: TextRow[];
  /** Published. */
  posts: PostRow[];
  /** Published rows of all kinds: own pages, system pages and campaign pages. */
  pages: PageRow[];
  /** Active and not ended. */
  campaigns: CampaignRow[];
};

export type SitemapEntry = {
  path: string;
  lastmod?: string;
  /** The page in each language, itself included. Only when there is more than one address. */
  alternates?: { lang: string; path: string }[];
};

/** The latest of the dates as ISO 8601; unknown or unreadable dates are skipped. */
function latest(...dates: (string | null | undefined)[]): string | undefined {
  const times = dates.map((d) => (d ? Date.parse(d) : NaN)).filter((t) => !Number.isNaN(t));
  return times.length ? new Date(Math.max(...times)).toISOString() : undefined;
}

/** Pages whose published block version is the whole content, so that its date is the page's date. */
const DATED_SYSTEM_PAGES: readonly SystemPageKey[] = ['om', 'integritet', 'villkor', 'accessibility'];

export function buildSitemapEntries(data: SitemapData): SitemapEntry[] {
  const { languages, modules } = data;
  /** The one address of a text in its own language, the same as its canonical link (useAddressLanguage). */
  const own = (name: string, row: SlugRow, lang: string) => {
    const at = offeredAddressLang(lang, languages, data.siteDefault);
    return { lang: at, path: route(name, at, slugOf(row)) };
  };
  const entries = new Map<string, SitemapEntry>();

  /** One page: an entry per address, with the others as alternatives. */
  const add = (versions: { lang: string; path: string; lastmod?: string }[]) => {
    const several = new Set(versions.map((v) => v.path)).size > 1;
    const fallback = versions.find((v) => v.lang === data.siteDefault) ?? versions[0];
    // x-default: for readers of any other language. The start page has `/`, which finds the visitor's language.
    const alternates = several
      ? [...versions.map(({ lang, path }) => ({ lang, path })), { lang: 'x-default', path: pathWithoutLang(fallback.path) === '/' ? '/' : fallback.path }]
      : undefined;
    for (const { path } of versions) {
      if (entries.has(path)) continue;
      const lastmod = latest(...versions.filter((v) => v.path === path).map((v) => v.lastmod));
      entries.set(path, { path, ...(lastmod && { lastmod }), ...(alternates && { alternates }) });
    }
  };
  const slugOf = (row: SlugRow) => encodeURIComponent(row.slug);

  // Built-in pages, whether or not they have a block version.
  for (const key of SYSTEM_PAGE_KEYS) {
    const { route: name, module } = SYSTEM_PAGES[key];
    if (module && !modules[module]) continue;
    // Without any instructor page there is no list either (404).
    if (key === 'instructors' && data.instructors.length === 0) continue;
    const dated = DATED_SYSTEM_PAGES.includes(key);
    add(languages.map((lang) => ({
      lang,
      path: route(name, lang),
      lastmod: dated ? data.pages.find((p) => p.system_key === key && p.lang === lang)?.updated_at ?? undefined : undefined,
    })));
  }
  add(languages.map((lang) => ({ lang, path: route('license', lang) })));

  // A course and a blog post have one address each, in their own language. An instructor's page has one per language
  // it has a text in.
  if (modules.courses) {
    for (const c of data.courses) add([{ ...own('courses', c, c.language), lastmod: latest(c.updated_at) }]);
  }
  // The instructors belong to the course module.
  if (modules.courses) {
    for (const i of data.instructors) {
      const others = Object.keys(i.bio_translations ?? {}).filter((lang) => lang !== i.language && languages.includes(lang));
      add([i.language, ...others].map((lang) => ({ ...own('instructors', i, lang), lastmod: latest(i.updated_at) })));
    }
  }
  if (modules.blog) {
    for (const p of data.posts) {
      add([{ ...own('blog', p, p.lang), lastmod: latest(p.updated_at) ?? latest(p.published_at) }]);
    }
  }
  if (modules.services) {
    for (const s of data.services) {
      add(titleLanguages(s, languages).map((lang) => ({ lang, path: route('services', lang, slugOf(s)), lastmod: latest(s.updated_at) })));
    }
  }

  // Own block pages. System and campaign pages are shown at their usual address, never at /page/<slug>.
  const systemSlugs = new Set<string>(SYSTEM_PAGE_KEYS.map(systemPageSlug));
  const ownPages = new Map<string, PageRow[]>();
  for (const page of data.pages) {
    if (page.system_key || page.campaign_id || systemSlugs.has(page.slug)) continue;
    ownPages.set(page.slug, [...(ownPages.get(page.slug) ?? []), page]);
  }
  for (const rows of ownPages.values()) {
    // The same choice as BlockPage.
    const shown = new Set(languages.map((lang) => pageVersion(rows, lang)!));
    add([...shown].map((r) => ({ lang: r.lang, path: blockPagePath(slugOf(r), offeredAddressLang(r.lang, languages, data.siteDefault)), lastmod: latest(r.updated_at) })));
  }

  if (modules.campaigns) {
    for (const c of data.campaigns) {
      const versions = data.pages.filter((p) => p.campaign_id === c.id);
      const withTitle = titleLanguages(c, languages);
      add(languages
        .filter((lang) => withTitle.includes(lang) || versions.some((p) => p.lang === lang))
        .map((lang) => ({
          lang,
          path: campaignPath(slugOf(c), lang),
          lastmod: latest(c.updated_at, versions.find((p) => p.lang === lang)?.updated_at),
        })));
    }
  }

  return [...entries.values()];
}

export function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/** `siteUrl` without a trailing slash. */
export function renderSitemap(siteUrl: string, entries: readonly SitemapEntry[]): string {
  const url = (path: string) => escapeXml(`${siteUrl}${path}`);
  const items = entries.slice(0, MAX_URLS).map((e) => [
    '  <url>',
    `    <loc>${url(e.path)}</loc>`,
    ...(e.lastmod ? [`    <lastmod>${escapeXml(e.lastmod)}</lastmod>`] : []),
    ...(e.alternates ?? []).map((a) => `    <xhtml:link rel="alternate" hreflang="${escapeXml(a.lang)}" href="${url(a.path)}"/>`),
    '  </url>',
  ].join('\n'));
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">
${items.join('\n')}
</urlset>
`;
}
