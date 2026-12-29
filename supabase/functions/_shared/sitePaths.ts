// The site's addresses in the edge functions: the same as src/lib/routes.ts for the
// paths that emails and Stripe return links use. The old addresses without a language redirect.
// Keep in step with src/lib/routes.ts (src/test/sitePathsSync.test.ts checks it).

import { EMAIL_TEXT, emailLang } from './emailI18n.ts';

export type SiteLang = 'sv' | 'en';

/** Which version of texts that only exist in Swedish and English (addresses, legal notices, tax names): Swedish for `sv`, otherwise English. */
export function contentLang(lang: string): SiteLang {
  return lang === 'sv' ? 'sv' : 'en';
}

/** Public pages: `/<language>` + this, the same in every language. */
export const PUBLIC_PATHS = {
  courses: '/courses',
  services: '/services',
  blog: '/blog',
  community: '/community',
  contact: '/contact',
  terms: '/terms',
} as const;

/** Pages without a language in the address. */
export const SITE_PATHS = {
  appCourse: { sv: '/app/kurs', en: '/app/course' },
  appProfile: { sv: '/app/profil', en: '/app/profile' },
  certificate: { sv: '/intyg', en: '/certificate' },
  unsubscribe: { sv: '/avregistrering', en: '/unsubscribe' },
} as const satisfies Record<string, Record<SiteLang, string>>;

export type SitePathName = keyof typeof PUBLIC_PATHS | keyof typeof SITE_PATHS;

/** `'en'`/`'sv'` (also `en-GB`, `sv-SE`); anything else ⇒ `fallback` (Swedish if installed, otherwise English). */
export function siteLang(value: unknown, fallback: SiteLang = contentLang(emailLang(value))): SiteLang {
  const v = typeof value === 'string' ? value.trim().toLowerCase() : '';
  if (v === 'en' || v.startsWith('en-')) return 'en';
  if (v === 'sv' || v.startsWith('sv-')) return 'sv';
  return fallback;
}

const isInstalled = (lang: string) => Object.keys(EMAIL_TEXT).includes(lang);

/** The language in the address of a page: any installed language, otherwise as `siteLang`. */
export function pageLang(value: unknown): string {
  return typeof value === 'string' && isInstalled(value) ? value : siteLang(value);
}

/** The path of a page, without the site's address. A language that is not installed gives the English page. */
function sitePath(name: SitePathName, lang: string): string {
  if (name in PUBLIC_PATHS) return `/${isInstalled(lang) ? lang : 'en'}${PUBLIC_PATHS[name as keyof typeof PUBLIC_PATHS]}`;
  return SITE_PATHS[name as keyof typeof SITE_PATHS][contentLang(lang)];
}

/** Absolute URL: `siteUrl` + the path in `lang` (+ `/slug`, URL-encoded). */
export function siteUrlFor(siteUrl: string, name: SitePathName, lang: string, slug?: string): string {
  const base = siteUrl.replace(/\/+$/, '') + sitePath(name, lang);
  return slug ? `${base}/${encodeURIComponent(slug)}` : base;
}
