// Also runs in Node, via api/sitemap.ts: relative imports with `.js`, types included (Vercel's build
// does not know the alias `@/`).
import { route } from '../routes.js';
import type { ModuleId } from '../../modules/settings.js';
import type { AppLanguage as Language } from '../languages.js';

/**
 * System pages: the site's built-in pages (the start page and the module pages) that can be
 * built from blocks in Admin → Pages. A system page is an ordinary row in `pages`
 * with `system_key` set (unique per language). If there is no published row in
 * the visitor's language, the page shows its old, built-in look — so nothing
 * changes on the site until an admin publishes a block version.
 *
 * `native` = the page has its own content that is not blocks (the service list,
 * the course list with search, events with signup, the contact form). It is shown where
 * the "Page's own content" block (`pageContent`) is placed.
 */
export const SYSTEM_PAGE_KEYS = ['start', 'tjanster', 'kurser', 'instructors', 'blogg', 'gemenskap', 'om', 'kontakt', 'integritet', 'villkor', 'accessibility'] as const;
export type SystemPageKey = (typeof SYSTEM_PAGE_KEYS)[number];

export type SystemPageDef = {
  key: SystemPageKey;
  /** Route name in `src/lib/routes.ts`. */
  route: string;
  /** The module the page belongs to; module off ⇒ the page returns 404 (ModuleGate). */
  module?: ModuleId;
  native: boolean;
  /** Label: `pages.system.names.<key>` in admin.json. */
};

export const SYSTEM_PAGES: Record<SystemPageKey, SystemPageDef> = {
  start: { key: 'start', route: 'home', native: false },
  tjanster: { key: 'tjanster', route: 'services', module: 'services', native: true },
  kurser: { key: 'kurser', route: 'courses', module: 'courses', native: true },
  // 404 for visitors while no instructor page is turned on, also with a block version (src/pages/Instructors.tsx).
  instructors: { key: 'instructors', route: 'instructors', module: 'courses', native: true },
  blogg: { key: 'blogg', route: 'blog', module: 'blog', native: true },
  gemenskap: { key: 'gemenskap', route: 'community', module: 'community', native: true },
  om: { key: 'om', route: 'about', native: false },
  kontakt: { key: 'kontakt', route: 'contact', native: true },
  // The policy has no hero and no module; the template is built by src/lib/privacyPolicy.ts.
  integritet: { key: 'integritet', route: 'privacy', native: false },
  // Terms of use/sale: no hero and no module; the template is built by src/lib/termsOfService.ts.
  villkor: { key: 'villkor', route: 'terms', native: false },
  // Accessibility statement: no hero and no module; the template is built by src/lib/accessibilityStatement.ts.
  accessibility: { key: 'accessibility', route: 'accessibility', native: false },
};

export function isSystemPageKey(v: unknown): v is SystemPageKey {
  return typeof v === 'string' && (SYSTEM_PAGE_KEYS as readonly string[]).includes(v);
}

export function systemPagePath(key: SystemPageKey, lang: Language): string {
  return route(SYSTEM_PAGES[key].route, lang);
}

/** The system pages' keys are the same as the theme's page ids for the hero (the instructor list and the legal pages have no hero in the theme ⇒ null). */
export function systemKeyToPageId(key: SystemPageKey): Exclude<SystemPageKey, 'instructors' | 'integritet' | 'villkor' | 'accessibility'> | null {
  return key === 'instructors' || key === 'integritet' || key === 'villkor' || key === 'accessibility' ? null : key;
}

/**
 * Slug for a system page's row. The slug is not shown (the page is reached at its usual
 * address); `BlockPage` forwards `/sida/<slug>` there.
 */
export function systemPageSlug(key: SystemPageKey): string {
  return `system-${key}`;
}
