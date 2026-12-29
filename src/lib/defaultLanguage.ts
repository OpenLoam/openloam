/**
 * Default language per installation. Stored as a language code in
 * `admin_settings.default_language` (the table is publicly readable, nothing sensitive here).
 * New installations get English; existing ones get `sv` from the migration.
 *
 * Language order (the first hit wins):
 *   1. The address: `/sv/about` is Swedish for everyone. Also remembered in this tab (sessionStorage), so that
 *      `/`, `/login` … that say nothing keep the language of the page the visitor came from.
 *      In `/app` and `/admin` a signed-in user's `profiles.preferred_language` comes before it (LanguageContext).
 *   2. Explicit choice: the cookie `lang` (set only when the visitor chooses a language or has
 *      `profiles.preferred_language`).
 *   3. The browser's language, if the site offers it.
 *   4. The installation's default language (`default_language`, cached in localStorage so that the first
 *      render is right), before the first fetch the build's `VITE_DEFAULT_LANGUAGE`,
 *      otherwise English.
 * Only languages the site offers count (`admin_settings.languages`, src/lib/languages.ts).
 * Missing translation keys always fall back to English (`fallbackLng: 'en'`).
 */
import { siteConfig } from '@/config/site';
import {
  FALLBACK_LANGUAGE, INSTALLED_CODES, readCachedEnabledLanguages, type AppLanguage,
} from '@/lib/languages';
import { addressLang } from '@/lib/routes';

export const DEFAULT_LANGUAGE_KEY = 'default_language';
/** sessionStorage key for the language of the latest address or choice in this tab (also read by the FOUC script in index.html). */
export const ADDRESS_LANGUAGE_KEY = 'address_language';
/** localStorage key for the cached value (also read by the FOUC script in index.html). */
export const DEFAULT_LANGUAGE_CACHE_KEY = 'default_language_cache';
export const LANGUAGE_COOKIE = 'lang';


/** `'sv'`, `'sv-SE'`, `'EN_us'` ⇒ the language code, if it is among `allowed`; anything else ⇒ null. */
export function toSupportedLanguage(
  value: unknown, allowed: readonly AppLanguage[] = INSTALLED_CODES,
): AppLanguage | null {
  if (typeof value !== 'string') return null;
  const base = value.trim().toLowerCase().split(/[-_]/)[0];
  return allowed.includes(base) ? base : null;
}

/** Crash-safe: missing, broken or unknown value ⇒ English. Also accepts `"sv"` as a JSON string. */
export function parseDefaultLanguage(raw: string | null | undefined): AppLanguage {
  if (!raw) return FALLBACK_LANGUAGE;
  const direct = raw.trim();
  if (INSTALLED_CODES.includes(direct)) return direct;
  try {
    const p = JSON.parse(raw);
    return INSTALLED_CODES.includes(p) ? p : FALLBACK_LANGUAGE;
  } catch {
    return FALLBACK_LANGUAGE;
  }
}

/** The language order above as a pure function. */
export function pickLanguage(opts: {
  /** The language of the address, or the one remembered in this tab. */
  address?: string | null;
  explicit?: string | null;
  browser?: readonly string[];
  installationDefault?: string | null;
  /** The languages the site offers; all installed if left out. */
  enabled?: readonly AppLanguage[];
}): AppLanguage {
  const enabled = opts.enabled ?? INSTALLED_CODES;
  for (const wanted of [opts.address, opts.explicit, ...(opts.browser ?? []), opts.installationDefault, FALLBACK_LANGUAGE]) {
    const l = toSupportedLanguage(wanted, enabled);
    if (l) return l;
  }
  return enabled[0] ?? FALLBACK_LANGUAGE;
}

export function readLanguageCookie(): AppLanguage | null {
  if (typeof document === 'undefined') return null;
  const m = document.cookie.match(new RegExp(`(?:^|; )${LANGUAGE_COOKIE}=([^;]*)`));
  return m ? toSupportedLanguage(decodeURIComponent(m[1])) : null;
}

/** The explicit choice made since the page was loaded, for browsers where the cookie cannot be written. */
let chosenLanguage: AppLanguage | null = null;

/** Remembers an explicit choice: in the cookie, and in memory until the page is loaded again. */
export function writeLanguageCookie(lang: AppLanguage): void {
  chosenLanguage = lang;
  if (typeof document === 'undefined') return;
  document.cookie = `${LANGUAGE_COOKIE}=${lang}; max-age=${60 * 60 * 24 * 365}; path=/; SameSite=Lax`;
}

export function readCachedDefaultLanguage(): AppLanguage | null {
  try {
    return toSupportedLanguage(localStorage.getItem(DEFAULT_LANGUAGE_CACHE_KEY));
  } catch {
    return null;
  }
}

export function cacheDefaultLanguage(lang: AppLanguage): void {
  try {
    localStorage.setItem(DEFAULT_LANGUAGE_CACHE_KEY, lang);
  } catch { /* private mode */ }
}

function browserLanguages(): string[] {
  if (typeof navigator === 'undefined') return [];
  return [...(navigator.languages ?? []), navigator.language].filter(Boolean);
}

/** The build's default language (`VITE_DEFAULT_LANGUAGE`, the same as the static `<html lang>`), or null. */
export function buildDefaultLanguage(): AppLanguage | null {
  return toSupportedLanguage(siteConfig.defaultLanguage);
}

/** Kept in memory too, for browsers where storage is blocked. */
let tabLanguage: AppLanguage | null = null;

/** Remembers the language of the address, or a choice made where the address has none, until the tab is closed. */
export function rememberTabLanguage(lang: AppLanguage): void {
  tabLanguage = lang;
  try {
    sessionStorage.setItem(ADDRESS_LANGUAGE_KEY, lang);
  } catch { /* storage is blocked */ }
}

function readTabLanguage(): AppLanguage | null {
  try {
    return toSupportedLanguage(sessionStorage.getItem(ADDRESS_LANGUAGE_KEY));
  } catch {
    return null;
  }
}

/** The language order for this visitor, among the languages the site offers. */
export function detectLanguage(enabled: readonly AppLanguage[], installationDefault: string | null): AppLanguage {
  return pickLanguage({
    explicit: chosenLanguage ?? readLanguageCookie(), address: tabLanguage, browser: browserLanguages(), installationDefault, enabled,
  });
}

/** The language at startup, before the settings are fetched: cached values, then the build's default language. */
export function detectInitialLanguage(): AppLanguage {
  chosenLanguage = null;
  tabLanguage = readTabLanguage();
  const here = typeof window === 'undefined' ? null : addressLang(window.location.pathname);
  if (here) rememberTabLanguage(here);
  return detectLanguage(readCachedEnabledLanguages(), readCachedDefaultLanguage() ?? buildDefaultLanguage());
}
