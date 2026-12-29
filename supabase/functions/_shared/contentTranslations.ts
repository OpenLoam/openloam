/**
 * A content text in the recipient's language: Swedish is in the base column, English in `*_en` and
 * other languages in `translations`. Falls back to English and then to the base column.
 * The same rules as `localized` in src/lib/contentTranslations.ts; keep them in step.
 */
function own(row: Record<string, unknown>, field: string, lang: string): string {
  const translations = row.translations as Record<string, Record<string, unknown> | null> | null | undefined;
  const text = lang === 'sv' ? row[field] : lang === 'en' ? row[`${field}_en`] : translations?.[lang]?.[field];
  if (typeof text !== 'string') return '';
  // An editor's empty paragraph counts as empty.
  return text.replace(/<\/?p[^>]*>|<br\s*\/?>|&nbsp;/g, '').trim() === '' ? '' : text;
}

export function localized(row: object, field: string, lang: string): string {
  const r = row as Record<string, unknown>;
  return own(r, field, lang) || (lang === 'sv' ? '' : own(r, field, 'en') || own(r, field, 'sv'));
}
