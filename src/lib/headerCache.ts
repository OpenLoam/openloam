/**
 * The header as this browser last saw it, in localStorage, so that a reload shows the site's own
 * menu at once instead of the built-in one. Same idea as `design_tokens_cache` for the theme.
 *
 * - Only a stand-in until the real answer arrives: it is never put into React Query, so every page load
 *   still fetches, and the answer always wins (`useHeaderContent`).
 * - Only the fields below are written. All of them come from `admin_settings`, which is publicly
 *   readable, or say which of the pages in the menu are published. Never add personal data (owner, contact details, account) or a secret.
 * - Read through the same parsers as the database values, so a broken, old or tampered cache can
 *   neither crash the header nor get a link past `sanitizeHref`.
 */
import { parseDesignTokens, type DesignTokens } from '@/lib/designTokens';
import { parseMenuButtonLabels, serializeMenuButtonLabels, type MenuButtonLabels } from '@/lib/menuButton';
import { DEFAULT_NAVIGATION, parseNavigation, serializeNavigation, type MenuPages, type Navigation } from '@/lib/navigation';
import { readStorage, writeStorage } from '@/lib/siteLock';
import {
  DEFAULT_MODULE_SETTINGS, parseModuleSettings, serializeModuleSettings, type ModuleSettings,
} from '@/modules/settings';

export const HEADER_CACHE_KEY = 'header_cache';

/** The settings the header shows; the same names as in `SiteSettings`. */
export type HeaderSettings = {
  siteName: string;
  logoUrl: string;
  navCtaEnabled: boolean;
  navCtaLabels: MenuButtonLabels;
  navCtaHref: string;
};

export type HeaderContent = {
  navigation: Navigation;
  /** Decides which menu items are shown. */
  enabled: ModuleSettings['enabled'];
  menuPages: MenuPages;
  settings: HeaderSettings;
  design: DesignTokens['header'];
};

const MAX_TEXT = 2000;
const text = (v: unknown) => (typeof v === 'string' && v.length <= MAX_TEXT ? v : '');

function parseSettings(raw: unknown): HeaderSettings | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const s = raw as Record<string, unknown>;
  return {
    siteName: text(s.siteName),
    logoUrl: text(s.logoUrl),
    navCtaEnabled: s.navCtaEnabled !== false,
    navCtaLabels: parseMenuButtonLabels(typeof s.navCtaLabels === 'string' ? s.navCtaLabels : null),
    navCtaHref: text(s.navCtaHref), // sanitised in Navbar, like the saved value
  };
}

/** At most as many as a menu can hold. */
const MAX_MENU_PAGES = 200;
function parseMenuPages(raw: unknown): MenuPages | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  return Object.fromEntries(Object.entries(raw).filter(([, v]) => typeof v === 'boolean').slice(0, MAX_MENU_PAGES));
}

/** The parts that are usable; a missing or broken part is left out and counts as "not cached". */
export function parseHeaderCache(raw: string | null): Partial<HeaderContent> {
  try {
    const c = JSON.parse(raw ?? 'null') as Record<string, unknown> | null;
    if (!c || typeof c !== 'object' || c.v !== 1) return {};
    const out: Partial<HeaderContent> = {};
    // The parsers answer with the default *object* when the value cannot be used. A site whose menu is
    // the built-in one has it written out, which parses to a new object.
    const navigation = typeof c.navigation === 'string' ? parseNavigation(c.navigation) : DEFAULT_NAVIGATION;
    if (navigation !== DEFAULT_NAVIGATION) out.navigation = navigation;
    const modules = typeof c.modules === 'string' ? parseModuleSettings(c.modules) : DEFAULT_MODULE_SETTINGS;
    if (modules !== DEFAULT_MODULE_SETTINGS) out.enabled = modules.enabled;
    const menuPages = parseMenuPages(c.menuPages);
    if (menuPages) out.menuPages = menuPages;
    const settings = parseSettings(c.settings);
    if (settings) out.settings = settings;
    if (c.design && typeof c.design === 'object' && !Array.isArray(c.design)) {
      out.design = parseDesignTokens(JSON.stringify({ v: 1, header: c.design })).header;
    }
    return out;
  } catch {
    return {};
  }
}

/** Replaces the given parts and keeps the rest. Storage that is full or switched off is ignored. */
export function writeHeaderCache(parts: Partial<HeaderContent>): void {
  const old = readStorage(HEADER_CACHE_KEY);
  const { navigation, enabled, menuPages, settings, design } = { ...parseHeaderCache(old), ...parts };
  const value = JSON.stringify({
    v: 1,
    // Field by field: whatever else the objects hold stays out of the browser's storage.
    ...(navigation ? { navigation: serializeNavigation(navigation) } : {}),
    ...(enabled ? { modules: serializeModuleSettings({ v: 1, enabled }) } : {}),
    ...(menuPages && Object.keys(menuPages).length ? { menuPages } : {}),
    ...(settings ? {
      settings: {
        siteName: settings.siteName,
        logoUrl: settings.logoUrl,
        navCtaEnabled: settings.navCtaEnabled,
        navCtaLabels: serializeMenuButtonLabels(settings.navCtaLabels),
        navCtaHref: settings.navCtaHref,
      },
    } : {}),
    ...(design ? { design: { style: design.style, layout: design.layout, linkStyle: design.linkStyle } } : {}),
  });
  if (value !== old) writeStorage(HEADER_CACHE_KEY, value);
}
