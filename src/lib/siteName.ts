import { cleanTranslations, localized, type Translations } from '@/lib/contentTranslations';
import type { AppLanguage } from '@/lib/languages';

/**
 * The site's name and tagline per language. Swedish is in `admin_settings.site_name`/`site_tagline` (also the
 * fallback, and what emails and the setup script use), English in `site_name_en`/`site_tagline_en`, and the other
 * languages as JSON in `site_translations` (`{ v: 1, translations: { es: { name, tagline } } }`): the same shape as
 * content fields, so the same helpers read and write them.
 */
export const SITE_TRANSLATIONS_KEY = 'site_translations';
export interface SiteTexts {
  name: string;
  name_en: string;
  tagline: string;
  tagline_en: string;
  translations: Translations;
}

/** Crash-safe: a missing or broken setting ⇒ no translations. */
export function parseSiteTexts(settings: Record<string, string | undefined> | undefined): SiteTexts {
  let saved: unknown = null;
  try {
    const p = JSON.parse(settings?.[SITE_TRANSLATIONS_KEY] || 'null') as { v?: unknown; translations?: unknown } | null;
    if (p?.v === 1) saved = p.translations;
  } catch { /* broken ⇒ none */ }
  return {
    name: settings?.site_name ?? '', name_en: settings?.site_name_en ?? '',
    tagline: settings?.site_tagline ?? '', tagline_en: settings?.site_tagline_en ?? '',
    translations: cleanTranslations(saved),
  };
}

/** What is saved, by key in `admin_settings`. No translations ⇒ an empty value. */
export function siteTextValues(texts: SiteTexts): Record<string, string> {
  const translations = cleanTranslations(texts.translations);
  return {
    site_name: texts.name.trim(), site_name_en: texts.name_en.trim(),
    site_tagline: texts.tagline.trim(), site_tagline_en: texts.tagline_en.trim(),
    [SITE_TRANSLATIONS_KEY]: Object.keys(translations).length ? JSON.stringify({ v: 1, translations }) : '',
  };
}

type Named = { siteName: string; siteTagline: string; siteTexts?: SiteTexts };
/** The name and tagline for a visitor: their language, else English, else the saved one, else the build's. */
export function siteTextsIn(settings: Named, language: AppLanguage): { siteName: string; siteTagline: string } {
  const texts = settings.siteTexts ?? parseSiteTexts(undefined);
  return {
    siteName: localized(texts, 'name', language) || settings.siteName,
    siteTagline: localized(texts, 'tagline', language) || settings.siteTagline,
  };
}
