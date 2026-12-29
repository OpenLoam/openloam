// Which languages a service or a campaign exists in, for its canonical address and the sitemap.
// Also imported by api/_sitemap.ts, which runs in Node: no `@/`, and `.js` on any runtime import.

/** Texts per language as in src/lib/contentTranslations.ts: `title` (Swedish/base), `title_en`, `translations`. */
export type TitleRow = {
  title?: string | null;
  title_en?: string | null;
  translations?: Record<string, { title?: unknown } | null> | null;
};

/** The languages that have a title of their own; if none has, the one the base column is shown for. */
export function titleLanguages(row: TitleRow, offered: readonly string[]): string[] {
  const own = offered.filter((lang) => {
    const text = lang === 'sv' ? row.title : lang === 'en' ? row.title_en : row.translations?.[lang]?.title;
    return typeof text === 'string' && text.trim() !== '';
  });
  return own.length ? own : [offered.includes('en') ? 'en' : offered[0]];
}

/**
 * The language of the text a visitor gets, in the same order as `localized`: their own, else English, else
 * Swedish. A service without an English text, read at `/services/x`, therefore declares `/tjanster/x`, which
 * is the only address the sitemap lists for it.
 */
export function shownLanguage(row: TitleRow, language: string, offered: readonly string[]): string {
  const own = titleLanguages(row, offered);
  return [language, 'en', 'sv'].find((lang) => own.includes(lang)) ?? own[0];
}
