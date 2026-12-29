import type { AppLanguage } from '@/lib/languages';
import { PACK_TEXTS } from './installedPacks.generated';

/**
 * The legal templates are built in, in Swedish and English. A pack can have its own (`locales/terms.json` …), but only
 * whole ones: `npm run lang:check` refuses a file where a text is missing, so nobody reads terms in two languages.
 * A language without one gives the English text.
 */
export type LegalNamespace = 'integritet' | 'terms' | 'accessibility';
const BUILT_IN: readonly AppLanguage[] = ['sv', 'en'];

const fromPack = (namespace: LegalNamespace, language: AppLanguage) =>
  (Object.keys(PACK_TEXTS).includes(language) ? PACK_TEXTS[language][namespace] as Record<string, string> | undefined : undefined);

/** The language the document is shown in for a reader of `language`. */
export function legalLanguage(namespace: LegalNamespace, language: AppLanguage): AppLanguage {
  return BUILT_IN.includes(language) || fromPack(namespace, language) ? language : 'en';
}

export function legalTexts(namespace: LegalNamespace, language: AppLanguage, builtIn: { sv: Record<string, string>; en: Record<string, string> }): Record<string, string> {
  if (language === 'sv') return builtIn.sv;
  return language === 'en' ? builtIn.en : fromPack(namespace, language) ?? builtIn.en;
}
