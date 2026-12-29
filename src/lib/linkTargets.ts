import { matchPath } from 'react-router-dom';
import { supabase } from '@/integrations/supabase/client';
import { blockPagePath, campaignPath } from '@/lib/blocks/paths';
import { SYSTEM_PAGE_KEYS, SYSTEM_PAGES, systemPagePath, type SystemPageKey } from '@/lib/blocks/systemPages';
import type { AppLanguage } from '@/lib/languages';
import { sanitizeHref } from '@/lib/navigation';
import { currentPath, pathWithoutLang, route } from '@/lib/routes';

/**
 * The site's own pages as link targets: what the page picker lists, and what a saved link leads to.
 * A link is stored as plain text, so it does not follow when a page's address changes; `checkLink` tells instead.
 */
export const STORED_GROUPS = ['page', 'course', 'service', 'post', 'campaign'] as const;
/** The groups that are read from the database, one light query each. */
export type StoredGroup = (typeof STORED_GROUPS)[number];
export type LinkGroup = 'builtin' | StoredGroup;
/** In the order they are listed. */
export const LINK_GROUPS: readonly LinkGroup[] = ['builtin', ...STORED_GROUPS];

export type LinkTarget = {
  group: LinkGroup;
  /** The slug, or for a built-in page its key in SYSTEM_PAGES. */
  id: string;
  /** The title per language it exists in. Built-in pages get theirs from the translations. */
  titles: Partial<Record<AppLanguage, string>>;
  /** `inactive`: a campaign that is not running. */
  state: 'public' | 'draft' | 'inactive';
};

/**
 * Under the admin lists' own query keys, so that whatever refreshes a list refreshes the link targets too:
 * a page that was just created is never reported as missing.
 */
export const LINK_TARGET_KEYS: Record<StoredGroup, readonly string[]> = {
  page: ['admin-pages', 'link-targets'],
  course: ['admin-courses', 'link-targets'],
  service: ['admin-services', 'link-targets'],
  post: ['admin-blog-posts', 'link-targets'],
  campaign: ['admin-campaigns', 'link-targets'],
};

export type PageTargetRow = { slug: string; lang: string; title: string; status: string };

/** One target per address: the versions of a page share it, and a visitor is shown any published version. */
export function pageTargets(rows: readonly PageTargetRow[]): LinkTarget[] {
  const bySlug = new Map<string, LinkTarget>();
  for (const row of rows) {
    const target = bySlug.get(row.slug) ?? { group: 'page', id: row.slug, titles: {}, state: 'draft' };
    target.titles[row.lang] = row.title;
    if (row.status === 'published') target.state = 'public';
    bySlug.set(row.slug, target);
  }
  return [...bySlug.values()].sort((a, b) => targetTitle(a, 'sv').localeCompare(targetTitle(b, 'sv')));
}

/** The API gives at most 1,000 rows per call (`max_rows`). An incomplete list would report working links as broken. */
const PAGE = 1000;
type Read<T> = PromiseLike<{ data: T[] | null; error: unknown }>;
async function readAll<T>(read: (from: number, to: number) => Read<T>): Promise<T[]> {
  const rows: T[] = [];
  for (;;) {
    const { data, error } = await read(rows.length, rows.length + PAGE - 1);
    if (error) throw error;
    rows.push(...(data ?? []));
    if ((data ?? []).length < PAGE) return rows;
  }
}

const published = (on: boolean | null): LinkTarget['state'] => (on ? 'public' : 'draft');
const bothTitles = (title: string, titleEn: string | null): LinkTarget['titles'] => ({ sv: title, ...(titleEn ? { en: titleEn } : {}) });

/** Ordinary reads with the signed-in person's own rights (RLS): an instructor never gets others' drafts. */
export const fetchLinkTargets: Record<StoredGroup, () => Promise<LinkTarget[]>> = {
  // System pages and campaign pages have addresses of their own (the groups `builtin` and `campaign`).
  page: async () => pageTargets(await readAll((from, to) => supabase
    .from('pages').select('slug, lang, title, status').is('system_key', null).is('campaign_id', null)
    .order('slug').order('lang').range(from, to))),
  course: async () => (await readAll((from, to) => supabase
    .from('courses').select('slug, title, language, is_published').order('title').order('slug').range(from, to)))
    .map((r) => ({ group: 'course', id: r.slug, titles: { [r.language]: r.title }, state: published(r.is_published) })),
  service: async () => (await readAll((from, to) => supabase
    .from('services').select('slug, title, title_en, is_published').order('title').order('slug').range(from, to)))
    .map((r) => ({ group: 'service', id: r.slug, titles: bothTitles(r.title, r.title_en), state: published(r.is_published) })),
  post: async () => (await readAll((from, to) => supabase
    .from('blog_posts').select('slug, title, lang, is_published').order('created_at', { ascending: false }).order('slug').range(from, to)))
    .map((r) => ({ group: 'post', id: r.slug, titles: { [r.lang]: r.title }, state: published(r.is_published) })),
  campaign: async () => (await readAll((from, to) => supabase
    .from('campaigns').select('slug, title, title_en, status, ends_at').order('created_at', { ascending: false }).order('slug').range(from, to)))
    .map((r) => ({
      group: 'campaign', id: r.slug, titles: bothTitles(r.title, r.title_en),
      state: r.status === 'active' && Date.parse(r.ends_at) >= Date.now() ? 'public' : 'inactive',
    })),
};

export const BUILTIN_TARGETS: readonly LinkTarget[] = SYSTEM_PAGE_KEYS.map((key) => ({ group: 'builtin', id: key, titles: {}, state: 'public' }));

/** The title in the language, otherwise in the one that exists. */
export function targetTitle(target: LinkTarget, lang: AppLanguage): string {
  return target.titles[lang] || target.titles.en || target.titles.sv || Object.values(target.titles).find(Boolean) || target.id;
}

/** The target exists in other languages only (services and campaigns always have a base text). */
export function onlyInOtherLanguage(target: LinkTarget, lang: AppLanguage): AppLanguage | null {
  if (target.group !== 'page' && target.group !== 'course' && target.group !== 'post') return null;
  return target.titles[lang] ? null : Object.keys(target.titles).sort().find((l) => target.titles[l]) ?? null;
}

const PATHS: Record<LinkGroup, (id: string, lang: AppLanguage) => string> = {
  builtin: (id, lang) => systemPagePath(id as SystemPageKey, lang),
  page: blockPagePath,
  course: (id, lang) => route('courses', lang, id),
  service: (id, lang) => route('services', lang, id),
  post: (id, lang) => route('blog', lang, id),
  campaign: campaignPath,
};

/** The address in the language of the page that the link is on. */
export function targetPath(target: Pick<LinkTarget, 'group' | 'id'>, lang: AppLanguage): string {
  return PATHS[target.group](target.id, lang);
}

// ── What a saved link leads to ────────────────────────────────────────────

export type LinkRef = { path: string; group: LinkGroup; id: string };

/** The site's own path in a link (`/x`, or the full address when it is this site's), without `?` and `#`. */
function ownPath(href: string, siteUrl?: string): string | null {
  const safe = sanitizeHref(href);
  if (!safe) return null;
  if (!safe.external) return safe.href.split(/[?#]/)[0];
  try {
    const url = new URL(safe.href);
    return siteUrl && url.origin === new URL(siteUrl).origin ? currentPath(url.pathname) : null;
  } catch {
    return null;
  }
}

/** Slugs may have letters such as å, which a full or copied address writes as %C3%A5. */
function decoded(slug: string): string {
  try {
    return decodeURIComponent(slug);
  } catch {
    return slug;
  }
}

/** The page a link points at, in any language's address. Null: another site, or an address that is not one of these. */
export function parseLink(href: string, siteUrl?: string): LinkRef | null {
  const path = ownPath(href, siteUrl);
  if (path === null) return null;
  const page = pathWithoutLang(path);
  for (const key of SYSTEM_PAGE_KEYS) {
    if (matchPath(pathWithoutLang(route(SYSTEM_PAGES[key].route, 'en')), page)) return { path, group: 'builtin', id: key };
  }
  for (const group of STORED_GROUPS) {
    const id = decoded(matchPath(pathWithoutLang(PATHS[group](':slug', 'en')), page)?.params.slug ?? '');
    // Rows of system and campaign pages forward to their real address.
    if (id && !(group === 'page' && /^(system|kampanj)-/.test(id))) return { path, group, id };
  }
  return null;
}

export type LinkProblem = 'missing' | 'moduleOff' | 'draft' | 'inactive';
export type LinkCheck = { ref: LinkRef; target: LinkTarget | null; problem: LinkProblem | null };

/** `targets`: the list of the link's group, or undefined while it is not known (then nothing is said to be missing). */
export function checkLink(ref: LinkRef, targets: readonly LinkTarget[] | undefined, isPathEnabled: (path: string) => boolean): LinkCheck {
  const list = ref.group === 'builtin' ? BUILTIN_TARGETS : targets;
  const target = list?.find((x) => x.id === ref.id) ?? null;
  const problem: LinkProblem | null = list && !target ? 'missing'
    : !isPathEnabled(ref.path) ? 'moduleOff'
    : !target || target.state === 'public' ? null
    : target.state;
  return { ref, target, problem };
}
