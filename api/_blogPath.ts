// The blog's addresses on the server side. The rules are shared with the app: src/lib/routes.ts.
import type { SupabaseClient } from '@supabase/supabase-js';
import { FALLBACK_LANGUAGE, INSTALLED_CODES, LANGUAGES_KEY, parseEnabledLanguages } from '../src/lib/languages.js';
import { offeredAddressLang, route } from '../src/lib/routes.js';

export type SiteLanguages = { offered: readonly string[]; siteDefault: string };

/** From the stored settings; without a default language the build's (`VITE_DEFAULT_LANGUAGE`), otherwise English. */
export function siteLanguages(settings: Record<string, string | null | undefined>): SiteLanguages {
  const known = (value: string | null | undefined) => {
    const code = (value ?? '').replace(/["\s]/g, '').toLowerCase().split(/[-_]/)[0]; // also `"sv"` and `sv-SE`
    return INSTALLED_CODES.includes(code) ? code : null;
  };
  const offered = parseEnabledLanguages(settings[LANGUAGES_KEY]);
  const siteDefault = known(settings.default_language) ?? known(process.env.VITE_DEFAULT_LANGUAGE) ?? FALLBACK_LANGUAGE;
  return { offered, siteDefault: offeredAddressLang(siteDefault, offered, null) };
}

/** Never fails: without the settings every installed language counts as offered. */
export async function loadSiteLanguages(supabase: SupabaseClient): Promise<SiteLanguages> {
  const { data } = await supabase.from('admin_settings').select('key, value').in('key', [LANGUAGES_KEY, 'default_language']);
  return siteLanguages(Object.fromEntries((data ?? []).map((r) => [r.key, r.value as string])));
}

/** The one address of a post, in the post's own language. */
export function postPath(post: { slug: string; lang?: string | null }, { offered, siteDefault }: SiteLanguages): string {
  return route('blog', offeredAddressLang(post.lang ?? siteDefault, offered, siteDefault), post.slug);
}
