/**
 * Installed languages and which of them the site offers.
 *
 * `INSTALLED_LANGUAGES` is the register: the installed language packs (languages.json) and
 * English, which is always built in. `admin_settings.languages` (`{ v: 1, enabled: [...] }`, publicly
 * readable, nothing sensitive) says which of them visitors can choose. The default language stays
 * in `admin_settings.default_language` (src/lib/defaultLanguage.ts), so there is one place for it.
 *
 * Crash-safe: a missing or broken setting ⇒ all installed languages, as before the setting existed.
 */
import { PACK_LANGUAGES } from '../i18n/installedLanguages.generated.js'; // `.js`: also runs in Node, via api/sitemap.ts

export type AppLanguage = string;

/**
 * The tax name, and on the server the texts about withdrawal and the seller, exist in Swedish and English only.
 * The legal templates: src/i18n/legalTexts.ts.
 * Pages, courses, blog posts and menu labels can be in every language: `pageLanguages` and `pageVersion` below.
 * Content fields (`title`/`title_en` …) too: src/lib/contentTranslations.ts.
 */
export type ContentLang = 'sv' | 'en';
export const CONTENT_LANGS: readonly ContentLang[] = ['sv', 'en'];

export interface InstalledLanguage {
  code: AppLanguage;
  /** The language's own name, shown in the language switcher. */
  name: string;
  /** BCP 47 locale for dates and numbers. */
  locale: string;
}

export const INSTALLED_LANGUAGES: readonly InstalledLanguage[] = [
  ...PACK_LANGUAGES.map(({ code, name, locale }) => ({ code, name, locale })),
  { code: 'en', name: 'English', locale: 'en-GB' },
];
export const INSTALLED_CODES: readonly AppLanguage[] = INSTALLED_LANGUAGES.map((l) => l.code);
export const FALLBACK_LANGUAGE: AppLanguage = 'en';

export const LANGUAGES_KEY = 'languages';
/** localStorage key for the enabled codes (also read by the FOUC script in index.html). */
export const LANGUAGES_CACHE_KEY = 'languages_cache';

const byCode = new Map(INSTALLED_LANGUAGES.map((l) => [l.code, l]));

/** The language's own name; an unknown code is shown as it is. */
export function languageName(code: AppLanguage): string {
  return byCode.get(code)?.name ?? code;
}

/** BCP 47 locale; an unknown code gets the fallback language's. */
export function languageLocale(code: AppLanguage): string {
  return (byCode.get(code) ?? byCode.get(FALLBACK_LANGUAGE)!).locale;
}

/** Which content version a language reads: Swedish for `sv`, English for everything else. */
export function contentLang(language: AppLanguage): ContentLang {
  return language === 'sv' ? 'sv' : 'en';
}

/**
 * The languages a page can be written in: those the site offers, plus any that already has a version, so that
 * one written before its language was turned off or removed can still be found.
 */
export function pageLanguages(enabled: readonly AppLanguage[], existing: readonly AppLanguage[] = []): AppLanguage[] {
  return [...new Set([...enabled, ...[...existing].sort()])];
}

/** The version of a page a visitor sees: their language, else English (Swedish visitors: none), else Swedish, else what there is. */
export function pageVersion<T extends { lang: string }>(rows: readonly T[], language: AppLanguage): T | undefined {
  const inLang = (lang: string) => rows.find((r) => r.lang === lang);
  return inLang(language) ?? inLang(contentLang(language)) ?? inLang('sv') ?? rows[0];
}

/** The language code in an address. A language that is not installed has no addresses, so English stands in. */
export function addressCode(language: AppLanguage): AppLanguage {
  return byCode.has(language) ? language : FALLBACK_LANGUAGE;
}

/** Known codes only, without duplicates and in the register's order. Nothing left ⇒ all installed. */
export function cleanEnabled(value: unknown): AppLanguage[] {
  const wanted = Array.isArray(value) ? value : [];
  const enabled = INSTALLED_CODES.filter((code) => wanted.includes(code));
  return enabled.length > 0 ? enabled : [...INSTALLED_CODES];
}

export function parseEnabledLanguages(raw: string | null | undefined): AppLanguage[] {
  if (!raw) return [...INSTALLED_CODES];
  try {
    const p = JSON.parse(raw) as { v?: unknown; enabled?: unknown } | null;
    return cleanEnabled(p?.v === 1 ? p.enabled : null);
  } catch {
    return [...INSTALLED_CODES];
  }
}

export function serializeEnabledLanguages(enabled: readonly AppLanguage[]): string {
  return JSON.stringify({ v: 1, enabled: cleanEnabled([...enabled]) });
}

export function readCachedEnabledLanguages(): AppLanguage[] {
  try {
    return cleanEnabled(JSON.parse(localStorage.getItem(LANGUAGES_CACHE_KEY) ?? 'null'));
  } catch {
    return [...INSTALLED_CODES];
  }
}

export function cacheEnabledLanguages(enabled: readonly AppLanguage[]): void {
  try {
    localStorage.setItem(LANGUAGES_CACHE_KEY, JSON.stringify(enabled));
  } catch { /* private mode */ }
}
