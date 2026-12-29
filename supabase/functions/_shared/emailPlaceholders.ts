import { EMAIL_TEXT, emailLocale, type EmailLang } from './emailI18n.ts';
import { escapeHtml } from './escapeHtml.ts';

/**
 * Placeholders for manual emails. Pure string replacement, no template engine and no
 * evaluation: `{{key}}` is replaced by a value looked up in a fixed list, nothing else is interpreted.
 * Keep the list in sync with src/lib/emailPlaceholders.ts (a test checks it).
 *
 * Decisions:
 *  - Unknown placeholders (`{{foo}}`) are left untouched, so a typo is visible in the received mail
 *    instead of silently vanishing.
 *  - A known placeholder without a value for this recipient is replaced by an empty string.
 *  - Values are escaped with escapeHtml in HTML; the subject line is plain text (only line breaks are
 *    removed, so a value can never inject a header line).
 *  - Replacement is a single pass: text that a value contains is never scanned again.
 */
export const PLACEHOLDER_KEYS = [
  'name',
  'first_name',
  'course_title',
  'course_url',
  'course_page_url',
  'cohort_name',
  'cohort_start',
  'site_name',
  'blog_title',
  'discord_url',
  // Only in automatic emails before an event
  'event_title',
  'event_start',
  'event_url',
] as const;

export type PlaceholderKey = (typeof PLACEHOLDER_KEYS)[number];
export type PlaceholderValues = Partial<Record<PlaceholderKey, string | null | undefined>>;

const KEY_SET: ReadonlySet<string> = new Set(PLACEHOLDER_KEYS);
const PATTERN = /\{\{\s*([a-z_]+)\s*\}\}/g;

/** The placeholders (known keys only) that occur in the text. */
export function placeholdersIn(text: string): PlaceholderKey[] {
  const found = new Set<PlaceholderKey>();
  for (const m of text.matchAll(PATTERN)) {
    if (KEY_SET.has(m[1])) found.add(m[1] as PlaceholderKey);
  }
  return [...found];
}

/** Replaces known placeholders in `text`. `mode` says how the values are escaped. */
export function applyPlaceholders(text: string, values: PlaceholderValues, mode: 'html' | 'text'): string {
  return text.replace(PATTERN, (whole, key: string) => {
    if (!KEY_SET.has(key)) return whole;
    const raw = String(values[key as PlaceholderKey] ?? '');
    return mode === 'html' ? escapeHtml(raw) : raw.replace(/[\r\n]+/g, ' ').trim();
  });
}

/** First word of a display name ('' when there is no name). */
export function firstNameOf(name: string | null | undefined): string {
  return (name ?? '').trim().split(/\s+/)[0] ?? '';
}

/** Cohort name as shown to people: the name, or a label for a self-paced cohort without a name. */
export function cohortLabel(
  cohort: { name?: string | null; self_paced?: boolean | null } | null | undefined,
  lang: EmailLang,
): string {
  if (!cohort) return '';
  const name = cohort.name?.trim() ?? '';
  if (name) return name;
  return cohort.self_paced ? EMAIL_TEXT[lang].cohort.selfPaced : '';
}

/** Start date of a cohort in the recipient's language; '' for self-paced cohorts (no start date) and missing dates. */
export function cohortStartLabel(
  cohort: { start_date?: string | null; self_paced?: boolean | null } | null | undefined,
  lang: EmailLang,
): string {
  if (!cohort || cohort.self_paced || !cohort.start_date) return '';
  const date = new Date(cohort.start_date);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleDateString(emailLocale(lang), { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' });
}
