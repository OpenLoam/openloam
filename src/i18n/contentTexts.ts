import type { AppLanguage } from '@/lib/languages';
import { PACK_TEXTS } from './installedPacks.generated';

const isGroup = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object';

function withFallback(own: unknown, english: Record<string, unknown>): Record<string, unknown> {
  const texts = isGroup(own) ? own : {};
  return Object.fromEntries(Object.entries(english).map(([key, text]) =>
    [key, isGroup(text) ? withFallback(texts[key], text) : texts[key] ?? text]));
}

/**
 * The texts of a namespace in the language of a piece of content (a page version, a certificate),
 * which need not be the language the user reads the site in. English where the pack is not
 * installed or lacks a text.
 */
export function contentTexts<T extends object>(namespace: string, english: T, lang: AppLanguage): T {
  return lang === 'en' ? english : withFallback(PACK_TEXTS[lang]?.[namespace], english as Record<string, unknown>) as T;
}
