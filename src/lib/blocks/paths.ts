import { addressCode, type AppLanguage } from '../languages.js'; // relative with `.js`: also used by api/sitemap.ts
/**
 * Public path to a block page: `/<language>/page/:slug`.
 * The menu editor can use it to link to pages.
 */
export function blockPagePath(slug: string, lang: AppLanguage): string {
  return `/${addressCode(lang)}/page/${slug}`;
}

/** The campaign's public address. Sent campaign emails link to the old ones, which redirect (`currentPath` in src/lib/routes.ts). */
export function campaignPath(slug: string, lang: AppLanguage): string {
  return `/${addressCode(lang)}/campaign/${slug}`;
}

/** Allowed slug: lowercase letters, digits and hyphens (same rule as in the database). */
export const SLUG_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;

export function slugify(input: string): string {
  return input
    .toLowerCase()
    .replace(/[åä]/g, 'a').replace(/ö/g, 'o')
    .normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 100)
    .replace(/-+$/g, '');
}
