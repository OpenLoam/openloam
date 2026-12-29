import type { PostgrestError } from '@supabase/supabase-js';
import { isMissingColumnError } from '@/lib/emailHistory';
import type { AppLanguage } from '@/lib/languages';

/**
 * Content fields in every language the site offers.
 *
 * Swedish is in the base column (`title`), English in `title_en`, and every other language in the jsonb
 * column `translations`: `{ "de": { "title": "…" } }` (migration 20261223250000). Always read and write
 * through these helpers, never the columns directly. `localized` has a copy for the edge functions in
 * supabase/functions/_shared/contentTranslations.ts; keep them in step.
 */
export type Translations = Record<AppLanguage, Record<string, string>>;

/** Empty, or an editor's empty paragraph. */
function isBlank(text: string): boolean {
  return text.replace(/<\/?p[^>]*>|<br\s*\/?>|&nbsp;/g, '').trim() === '';
}

/** The text stored for exactly this language, '' if there is none. Tolerates a missing or broken column. */
function own(row: object, field: string, lang: AppLanguage): string {
  const r = row as Record<string, unknown>;
  const translations = r.translations as Record<string, Record<string, unknown> | null> | null | undefined;
  const text = lang === 'sv' ? r[field] : lang === 'en' ? r[`${field}_en`] : translations?.[lang]?.[field];
  return typeof text === 'string' && !isBlank(text) ? text : '';
}

/** The text a visitor sees: their language, otherwise English, otherwise the base column. */
export function localized<T extends object>(row: T, field: keyof T & string, lang: AppLanguage): string {
  return own(row, field, lang) || (lang === 'sv' ? '' : own(row, field, 'en') || own(row, field, 'sv'));
}

/**
 * The language whose text also fills the base column: Swedish if the site offers it, otherwise English,
 * otherwise the first one. The base column is required in the database, and is the last fallback.
 */
export function baseLanguage(offered: readonly AppLanguage[]): AppLanguage {
  return offered.includes('sv') ? 'sv' : offered.includes('en') ? 'en' : offered[0];
}

/**
 * The language of the text `localized` gives, when it is another than the visitor's: for the `lang` attribute, so
 * that screen readers pronounce it right. In React, use `useTextLang`.
 */
export function foreignTextLang<T extends object>(
  row: T, field: keyof T & string, lang: AppLanguage, offered: readonly AppLanguage[],
): AppLanguage | undefined {
  if (own(row, field, lang)) return undefined;
  const shown = own(row, field, 'en') ? 'en' : own(row, field, 'sv') ? baseLanguage(offered) : lang;
  return shown === lang ? undefined : shown;
}

/** What a form shows for a language: its own text. The base language also shows a text that only the base column has. */
export function readText<T extends object>(row: T, field: keyof T & string, lang: AppLanguage, offered: readonly AppLanguage[]): string {
  return own(row, field, lang) || (lang === baseLanguage(offered) ? own(row, field, 'sv') : '');
}

/**
 * A copy of the form with the text changed. On a site without Swedish the base column follows the base
 * language, unless it holds a text of its own (Swedish from before the language was turned off).
 */
export function writeText<T extends object>(
  row: T, field: keyof T & string, lang: AppLanguage, value: string, offered: readonly AppLanguage[],
): T {
  if (lang === 'sv') return { ...row, [field]: value };
  const base = own(row, field, 'sv');
  const follows = lang === baseLanguage(offered) && (!base || base === readText(row, field, lang, offered));
  const next = { ...row, ...(follows ? { [field]: value } : {}) };
  if (lang === 'en') return { ...next, [`${field}_en`]: value };
  const all = ((row as { translations?: Translations }).translations ?? {}) as Translations;
  return { ...next, translations: { ...all, [lang]: { ...all[lang], [field]: value } } };
}

/** Without empty texts and languages, and without anything that is not text. */
export function cleanTranslations(value: unknown): Translations {
  const out: Translations = {};
  if (!value || typeof value !== 'object' || Array.isArray(value)) return out;
  for (const [lang, texts] of Object.entries(value)) {
    if (!/^[a-z]{2}$/.test(lang) || lang === 'sv' || lang === 'en' || !texts || typeof texts !== 'object') continue;
    const kept = Object.entries(texts as Record<string, unknown>)
      .filter((e): e is [string, string] => typeof e[1] === 'string' && !isBlank(e[1]))
      .map(([field, text]) => [field, text.trim()]);
    if (kept.length > 0) out[lang] = Object.fromEntries(kept);
  }
  return out;
}

/**
 * The column as part of what is saved. Left out when there is nothing to save and the saved row lacks the
 * column, so that saving works before the migration has been run. `saved` is the row as it was loaded.
 */
export function translationsPayload(value: unknown, saved: object | null | undefined): { translations?: Translations } {
  const translations = cleanTranslations(value);
  return (saved && 'translations' in saved) || Object.keys(translations).length > 0 ? { translations } : {};
}

/**
 * Runs a query with the column, and once more without it if the migration has not been run. The select text
 * is not a constant, so the row type cannot be derived: give it as T (or cast the data).
 */
export async function withTranslations<T = unknown, E extends { code?: string; message?: string } = PostgrestError>(
  run: (column: string) => PromiseLike<{ data: unknown; error: E | null }>,
): Promise<{ data: T | null; error: E | null }> {
  const result = await run(', translations');
  const { data, error } = isMissingColumnError(result.error) ? await run('') : result;
  return { data: data as T | null, error };
}
