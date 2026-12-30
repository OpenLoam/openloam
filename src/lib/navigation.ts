/**
 * The main menu (Navbar), editable in Admin → Design → Meny.
 *
 * Stored as JSON in `admin_settings` under the key `navigation` (versioned,
 * `v: 1`), the same pattern as `design_tokens` and `modules`. The table is
 * publicly readable — never store secrets here.
 *
 * The menu is a tree with at most two levels. A menu item points to a built-in
 * page (`page`), a module's start page (`module`), a campaign (`campaign`) or
 * a custom link (`external`: internal `/…` or `https://…`). Empty label ⇒
 * the target's built-in name (for pages and modules), so the default menu follows
 * the translations in the `nav` namespace just like before.
 */
import type { Language } from '@/contexts/languageContextValue';
import { contentLang, type AppLanguage } from '@/lib/languages';
import { blockPagePath, campaignPath, SLUG_RE as BLOCK_SLUG_RE } from '@/lib/blocks/paths';
import { currentPath, route } from '@/lib/routes';
import { isPathEnabled } from '@/modules/registry';
import { MODULE_IDS, type ModuleId, type ModuleSettings } from '@/modules/settings';

export const NAVIGATION_KEY = 'navigation';

export const NAV_ITEM_TYPES = ['page', 'module', 'campaign', 'external'] as const;
export type NavItemType = (typeof NAV_ITEM_TYPES)[number];

/** One text per language. `sv` and `en` are always there, possibly empty; other languages only when they have a text. */
export type NavLabel = { sv: string; en: string } & Record<AppLanguage, string>;

export type NavItem = {
  type: NavItemType;
  target: string;
  label: NavLabel;
  /** Submenu. First level only — deeper levels are removed by the parser. */
  children?: NavItem[];
};

export type Navigation = { v: 1; items: NavItem[] };

export const MAX_TOP_ITEMS = 12;
export const MAX_CHILD_ITEMS = 12;
export const MAX_LABEL_LENGTH = 60;
export const MAX_TARGET_LENGTH = 500;

/**
 * Modules that can be put in the menu: module id → route name (`src/lib/routes.ts`)
 * and label key in the `nav` namespace. Only modules with a public start page.
 */
export const MODULE_NAV_TARGETS: Partial<Record<ModuleId, { route: string; labelKey: string }>> = {
  services: { route: 'services', labelKey: 'services' },
  courses: { route: 'courses', labelKey: 'courses' },
  blog: { route: 'blog', labelKey: 'blog' },
  community: { route: 'community', labelKey: 'community' },
};

/** A page that can be chosen for menu items of type `page` (see `useNavPages`). */
export type NavPage = {
  id: string;
  /** Built-in name: key in the `nav` namespace … */
  labelKey?: string;
  /** … or ready text per language (e.g. a block page's title). */
  label?: NavLabel;
  path: (lang: Language) => string;
};

/**
 * An own page is a menu item of type `page` with the target `block:<slug>`. The address follows from the
 * target and the label is stored with the item, so the menu needs no query of its own to show it.
 */
const BLOCK_PAGE_PREFIX = 'block:';
export const blockPageTarget = (slug: string) => `${BLOCK_PAGE_PREFIX}${slug}`;
/** The slug of an own page, or null for the built-in pages. */
export function blockPageSlug(target: string): string | null {
  const slug = target.startsWith(BLOCK_PAGE_PREFIX) ? target.slice(BLOCK_PAGE_PREFIX.length) : '';
  return BLOCK_SLUG_RE.test(slug) ? slug : null;
}

/** Whether visitors can open each own page in the menu. A page that is missing here is not known yet. */
export type MenuPages = Record<string, boolean>;

/** The own pages in a menu, sorted and without duplicates. */
export function ownPageSlugs(nav: Navigation): string[] {
  const items = nav.items.flatMap((i) => [i, ...(i.children ?? [])]);
  const slugs = items.map((i) => (i.type === 'page' ? blockPageSlug(i.target) : null)).filter((s): s is string => !!s);
  return [...new Set(slugs)].sort();
}

/** Labels are read for languages that are not installed too, so that none is lost while a pack is away. */
const MAX_LABEL_LANGUAGES = 40;
function parseLabel(raw: unknown): NavLabel {
  const l = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const others = Object.keys(l)
    .filter((code) => /^[a-z]{2}(-[A-Z]{2})?$/.test(code) && code !== 'sv' && code !== 'en')
    .slice(0, MAX_LABEL_LANGUAGES)
    .map((code) => [code, str(l[code], MAX_LABEL_LENGTH)])
    .filter(([, text]) => text);
  return { sv: str(l.sv, MAX_LABEL_LENGTH), en: str(l.en, MAX_LABEL_LENGTH), ...Object.fromEntries(others) };
}

/** A label for a visitor whose language has none: English (Swedish visitors: none), then Swedish, then any. */
export function fallbackLabel(label: NavLabel, lang: AppLanguage): string {
  return label[contentLang(lang)] || label.sv || label.en || Object.values(label).find(Boolean) || '';
}

const empty = (): NavLabel => ({ sv: '', en: '' });

/** Exactly the menu that was hard-coded in Navbar before it could be edited. Do not change without reason. */
export const DEFAULT_NAVIGATION: Navigation = {
  v: 1,
  items: [
    { type: 'module', target: 'services', label: empty() },
    { type: 'module', target: 'courses', label: empty() },
    { type: 'module', target: 'blog', label: empty() },
    { type: 'module', target: 'community', label: empty() },
    { type: 'page', target: 'about', label: empty() },
  ],
};

// ── Sanitising of hrefs ───────────────────────────────────────────────────

export type SafeHref = { href: string; external: boolean };

/**
 * The same rule as the menu CTA: internal path `/…` (rendered with `<Link>`) or
 * external `https://…` (rendered with `<a target="_blank">`). Everything else
 * (`javascript:`, `http:`, relative paths, `//host`, `/\host`) ⇒ null.
 * `//` and `/\` are rejected because the browser interprets them as another host.
 * Saved links with an old address without a language (`/kurser`) lead straight to the new one.
 */
export function sanitizeHref(raw: string | null | undefined): SafeHref | null {
  const s = (raw ?? '').trim();
  if (!s || s.length > MAX_TARGET_LENGTH || /[\s<>"]/.test(s)) return null;
  if (/^https:\/\/[^/\\]/i.test(s)) return { href: s, external: true };
  if (s.startsWith('/') && !/^\/[/\\]/.test(s)) return { href: currentPath(s), external: false };
  return null;
}

/** Like `sanitizeHref`, but with a fallback (the menu CTA falls back to the contact page). */
export function sanitizeHrefOr(raw: string | null | undefined, fallback: string): SafeHref {
  return sanitizeHref(raw) ?? sanitizeHref(fallback) ?? { href: '/', external: false };
}

const SLUG_RE = /^[a-z0-9][a-z0-9-]*$/i;

// ── Parser ────────────────────────────────────────────────────────────────

function str(v: unknown, max: number): string {
  return typeof v === 'string' ? v.trim().slice(0, max) : '';
}

function parseItem(raw: unknown, depth: 0 | 1): NavItem | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const type = r.type as NavItemType;
  if (!NAV_ITEM_TYPES.includes(type)) return null;
  const target = str(r.target, MAX_TARGET_LENGTH);
  if (!target) return null;
  if (type === 'module' && !(MODULE_IDS as readonly string[]).includes(target)) return null;
  if (type === 'campaign' && !SLUG_RE.test(target)) return null;
  if (type === 'external' && !sanitizeHref(target)) return null;
  const item: NavItem = {
    type, target,
    label: parseLabel(r.label),
  };
  if (depth === 0 && Array.isArray(r.children)) {
    const children = r.children
      .map((c) => parseItem(c, 1))
      .filter((c): c is NavItem => !!c)
      .slice(0, MAX_CHILD_ITEMS);
    if (children.length) item.children = children;
  }
  return item;
}

/**
 * Crash-safe: missing value, broken JSON, unknown version or wrong shape ⇒
 * the default menu. Invalid menu items (unknown type, empty/unsafe target) are removed
 * one by one; level 3 and deeper are removed. An explicitly empty list
 * is respected (the admin has removed all menu items).
 */
export function parseNavigation(raw: string | null | undefined): Navigation {
  if (!raw) return DEFAULT_NAVIGATION;
  try {
    const p = JSON.parse(raw);
    if (!p || typeof p !== 'object' || p.v !== 1 || !Array.isArray(p.items)) return DEFAULT_NAVIGATION;
    const items = (p.items as unknown[])
      .map((i) => parseItem(i, 0))
      .filter((i): i is NavItem => !!i)
      .slice(0, MAX_TOP_ITEMS);
    return { v: 1, items };
  } catch {
    return DEFAULT_NAVIGATION;
  }
}

export function serializeNavigation(nav: Navigation): string {
  return JSON.stringify({ v: 1, items: nav.items });
}

// ── Resolution to links ───────────────────────────────────────────────────

export type ResolvedNavLink = {
  key: string;
  label: string;
  href: string;
  external: boolean;
  children: ResolvedNavLink[];
};

export type ResolveContext = {
  lang: Language;
  pages: readonly NavPage[];
  enabled: ModuleSettings['enabled'];
  /** Own pages that are a draft or deleted are hidden; one that is not known is shown. */
  menuPages?: MenuPages;
  /** Translates a key in the `nav` namespace (for pages' and modules' built-in names). */
  tNav: (key: string) => string;
};

function builtinLabel(item: NavItem, ctx: ResolveContext): string {
  if (item.type === 'module') {
    const m = MODULE_NAV_TARGETS[item.target as ModuleId];
    return m ? ctx.tNav(m.labelKey) : '';
  }
  if (item.type === 'page') {
    const page = ctx.pages.find((p) => p.id === item.target);
    if (!page) return '';
    return page.labelKey ? ctx.tNav(page.labelKey) : (page.label && (page.label[ctx.lang] || fallbackLabel(page.label, ctx.lang))) || '';
  }
  return '';
}

/** Href for a menu item, or null if the target is missing or switched off. */
export function navItemHref(item: NavItem, ctx: ResolveContext): SafeHref | null {
  let safe: SafeHref | null = null;
  switch (item.type) {
    case 'module': {
      const id = item.target as ModuleId;
      const m = MODULE_NAV_TARGETS[id];
      if (!m || ctx.enabled[id] === false) return null;
      safe = { href: route(m.route, ctx.lang), external: false };
      break;
    }
    case 'page': {
      const page = ctx.pages.find((p) => p.id === item.target);
      const slug = blockPageSlug(item.target);
      if (slug && ctx.menuPages?.[slug] === false) return null;
      safe = page ? sanitizeHref(page.path(ctx.lang)) : slug ? sanitizeHref(blockPagePath(slug, ctx.lang)) : null;
      break;
    }
    case 'campaign':
      if (ctx.enabled.campaigns === false || !SLUG_RE.test(item.target)) return null;
      safe = { href: campaignPath(item.target, ctx.lang), external: false };
      break;
    case 'external':
      safe = sanitizeHref(item.target);
      break;
  }
  // Internal links to a disabled module's pages are hidden, regardless of type.
  if (safe && !safe.external && !isPathEnabled(ctx.enabled, safe.href.split(/[?#]/)[0])) return null;
  return safe;
}

export function navItemLabel(item: NavItem, ctx: ResolveContext): string {
  return item.label[ctx.lang] || builtinLabel(item, ctx) || fallbackLabel(item.label, ctx.lang)
    || (item.type === 'page' && blockPageSlug(item.target)?.replace(/-/g, ' ')) || item.target;
}

/**
 * Turns the menu into links for Navbar. Menu items whose target is missing, unpublished or belongs to
 * a disabled module are hidden. If a parent is hidden, its visible children are moved up
 * to the first level so that they do not disappear along with it.
 */
export function resolveNavigation(nav: Navigation, ctx: ResolveContext): ResolvedNavLink[] {
  const out: ResolvedNavLink[] = [];
  nav.items.forEach((item, i) => {
    const children: ResolvedNavLink[] = [];
    (item.children ?? []).forEach((c, j) => {
      const h = navItemHref(c, ctx);
      if (h) children.push({ key: `${i}.${j}`, label: navItemLabel(c, ctx), ...h, children: [] });
    });
    const h = navItemHref(item, ctx);
    if (h) out.push({ key: `${i}`, label: navItemLabel(item, ctx), ...h, children });
    else out.push(...children);
  });
  return out;
}
