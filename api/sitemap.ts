// /sitemap.xml (rewritten here in vercel.json): the site's public pages for search engines.
// Read with the public key only. RLS lets anon read some rows that must not be listed (unlisted courses,
// ended campaigns), so every query also filters explicitly. A failed read gives 500 without a cache:
// an incomplete sitemap must never look like a complete one.
import type { VercelRequest, VercelResponse } from './_http.js';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { isLockedValue } from './_siteLock.js';
import {
  buildSitemapEntries, MAX_URLS, renderSitemap,
  type CampaignRow, type CourseRow, type InstructorRow, type PageRow, type PostRow, type TextRow,
} from './_sitemap.js';
import { siteLanguages } from './_blogPath.js';
import { LANGUAGES_KEY } from '../src/lib/languages.js';
import { MODULES_KEY, parseModuleSettings } from '../src/modules/settings.js';

const PAGE_SIZE = 1000; // PostgREST's default limit per response

const COUNT = { count: 'exact' } as const;

type Result = { data: unknown; count: number | null; error: { code?: string; message: string } | null };

/** All rows, however many there are: PostgREST silently cuts a response at its row limit. */
async function fetchAll<T>(query: (from: number, to: number) => PromiseLike<Result>): Promise<T[]> {
  const rows: T[] = [];
  while (rows.length < MAX_URLS) {
    const { data, count, error } = await query(rows.length, rows.length + PAGE_SIZE - 1);
    if (error) throw error;
    const batch = (data ?? []) as T[];
    rows.push(...batch);
    if (batch.length === 0 || (count !== null && rows.length >= count)) break;
  }
  return rows;
}

/** With the column `translations`, or without it where migration 20261223250000 has not been run. */
async function fetchTranslated<T>(query: (column: string) => (from: number, to: number) => PromiseLike<Result>): Promise<T[]> {
  try {
    return await fetchAll<T>(query(', translations'));
  } catch (error) {
    if ((error as { code?: string }).code !== '42703') throw error; // 42703 = undefined column
    return fetchAll<T>(query(''));
  }
}

/** The instructor pages that are turned on; none where migration 20261227150000 has not been run. */
async function fetchInstructors(supabase: SupabaseClient): Promise<InstructorRow[]> {
  const read = (columns: string) => fetchAll<InstructorRow>((from, to) => supabase.rpc('get_instructor_pages', {}, COUNT)
    .select(columns).range(from, to));
  try {
    return await read('slug, language, updated_at, bio_translations').catch((error) => {
      if ((error as { code?: string }).code !== '42703') throw error; // before migration 20261229130000
      return read('slug, language, updated_at');
    });
  } catch (error) {
    if ((error as { code?: string }).code !== 'PGRST202') throw error; // PGRST202 = no such function
    return [];
  }
}

async function fetchRows(supabase: SupabaseClient, now: string) {
  const [courses, instructors, services, posts, pages, campaigns] = await Promise.all([
    fetchAll<CourseRow>((from, to) => supabase.from('courses').select('slug, language, updated_at', COUNT)
      .eq('is_published', true).eq('listed', true).order('id').range(from, to)),
    fetchInstructors(supabase),
    fetchTranslated<TextRow>((column) => (from, to) => supabase.from('services').select(`slug, updated_at, title, title_en${column}`, COUNT)
      .eq('is_published', true).order('id').range(from, to)),
    fetchAll<PostRow>((from, to) => supabase.from('blog_posts').select('slug, lang, updated_at, published_at', COUNT)
      .eq('is_published', true).order('id').range(from, to)),
    fetchAll<PageRow>((from, to) => supabase.from('pages').select('slug, lang, updated_at, system_key, campaign_id', COUNT)
      .eq('status', 'published').order('id').range(from, to)),
    // Column grants: never `*` here. The same filter as the home page's campaign banner.
    fetchTranslated<CampaignRow>((column) => (from, to) => supabase.from('campaigns').select(`id, slug, updated_at, title, title_en${column}`, COUNT)
      .eq('status', 'active').gte('ends_at', now).order('id').range(from, to)),
  ]);
  return { courses, instructors, services, posts, pages, campaigns };
}

/** The site's address: Admin → Settings, else VITE_SITE_URL. One without `https://` cannot be used in a sitemap. */
function siteUrlFrom(setting: string | undefined): string {
  const url = [setting, process.env.VITE_SITE_URL]
    .map((value) => (value ?? '').trim().replace(/\/+$/, ''))
    .find((value) => /^https?:\/\/[^/]/.test(value));
  if (!url) throw new Error('no valid site address (admin_settings.site_url or VITE_SITE_URL)');
  return url;
}

export default async function handler(_req: VercelRequest, res: VercelResponse) {
  res.setHeader('Cache-Control', 'no-store');

  // Demo mode: the demo site must not be indexed.
  if (process.env.VITE_DEMO_MODE === 'true') {
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    return res.status(404).send('No sitemap in demo mode');
  }

  try {
    const supabase = createClient(process.env.VITE_SUPABASE_URL!, process.env.VITE_SUPABASE_ANON_KEY!);
    const { data, error } = await supabase.from('admin_settings').select('key, value')
      .in('key', ['site_lock', 'site_url', 'default_language', LANGUAGES_KEY, MODULES_KEY]);
    if (error) throw error;
    const settings = Object.fromEntries((data ?? []).map((r) => [r.key, r.value as string]));

    // Locked mode: reveal nothing.
    if (isLockedValue(settings.site_lock)) return res.status(503).send('Service unavailable');

    const siteUrl = siteUrlFrom(settings.site_url);
    const { offered, siteDefault } = siteLanguages(settings);
    const entries = buildSitemapEntries({
      languages: offered,
      siteDefault,
      modules: parseModuleSettings(settings[MODULES_KEY]).enabled,
      ...await fetchRows(supabase, new Date().toISOString()),
    });
    if (entries.length > MAX_URLS) console.warn(`sitemap: ${entries.length} addresses, only the first ${MAX_URLS} are included`);

    res.setHeader('Content-Type', 'application/xml; charset=utf-8');
    res.setHeader('Cache-Control', 's-maxage=900, stale-while-revalidate=3600');
    return res.status(200).send(renderSitemap(siteUrl, entries));
  } catch (error) {
    console.error('sitemap:', (error as { message?: string })?.message ?? error);
    return res.status(500).send('Internal server error');
  }
}
