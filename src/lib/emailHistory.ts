// Filtering, paging and column handling for the sent-email history in Admin > Email.
// Pure helpers only (no imports), so they can be unit tested without a database.

export const HISTORY_PAGE_SIZE = 20;

export const EMAIL_TYPES = ['kursinfo', 'kursaktiviteter', 'nykurser', 'marknadsforing', 'nyheter'] as const;

/** Where a logged email came from. Mirrors the CHECK on sent_emails.source. */
export const EMAIL_SOURCES = ['manual', 'campaign', 'welcome', 'automation'] as const;
export type EmailSource = (typeof EMAIL_SOURCES)[number];

/** Values of sent_emails.recipient_type: the form's four plus the campaign model's extra ones. */
export const RECIPIENT_TYPES = [
  'all',
  'all_including_leads',
  'course',
  'campaign_leads',
  'course_students',
  'service_buyers',
  'newsletter',
  'participants',
  'event',
] as const;

export interface HistoryFilters {
  type: string;
  source: string;
  recipientType: string;
  courseId: string;
  /** Local date, YYYY-MM-DD (from an <input type="date">). */
  from: string;
  to: string;
  search: string;
}

export const EMPTY_FILTERS: HistoryFilters = {
  type: '', source: '', recipientType: '', courseId: '', from: '', to: '', search: '',
};

/** Columns for the list. `html` is left out on purpose: it is fetched when a mail is previewed or reused. */
export const LIST_COLUMNS_BASE =
  'id, subject, email_type, recipient_type, course_id, recipient_count, succeeded, failed, sent_at';
export const LIST_COLUMNS_WITH_SOURCE = `${LIST_COLUMNS_BASE}, source`;

/**
 * Escapes LIKE wildcards so a search for "100%" or "a_b" matches literally. PostgREST also treats
 * `*` as a wildcard in ilike values and cannot escape it, so it is removed from the search text.
 */
export function escapeLikePattern(text: string): string {
  return text.replace(/\*/g, '').replace(/[\\%_]/g, (c) => `\\${c}`);
}

/** `%text%` pattern for ilike, or null for an empty search. */
export function subjectPattern(search: string): string | null {
  const trimmed = search.trim();
  return trimmed ? `%${escapeLikePattern(trimmed)}%` : null;
}

function parseLocalDate(value: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return Number.isNaN(d.getTime()) ? null : d;
}

/** ISO instant for the start of the given local day, or null for empty/invalid input. */
export function periodStartIso(from: string): string | null {
  return parseLocalDate(from)?.toISOString() ?? null;
}

/** ISO instant for the start of the day AFTER the given local day (exclusive upper bound). */
export function periodEndExclusiveIso(to: string): string | null {
  const d = parseLocalDate(to);
  if (!d) return null;
  d.setDate(d.getDate() + 1);
  return d.toISOString();
}

/** True if any filter is set. */
export function hasActiveFilters(f: HistoryFilters): boolean {
  return Object.values(f).some((v) => v.trim() !== '');
}

/** The part of the supabase-js filter builder that is used here. */
export interface FilterBuilder<T> {
  eq(column: string, value: string): T;
  ilike(column: string, pattern: string): T;
  gte(column: string, value: string): T;
  lt(column: string, value: string): T;
}

/**
 * Applies the filters in the database. `sourceSupported` is false when the `source` column does not
 * exist yet (migration not run): the source filter is then ignored.
 */
export function applyHistoryFilters<T extends FilterBuilder<T>>(
  query: T,
  filters: HistoryFilters,
  sourceSupported: boolean,
): T {
  let q = query;
  if (filters.type) q = q.eq('email_type', filters.type);
  if (filters.source && sourceSupported) q = q.eq('source', filters.source);
  if (filters.recipientType) q = q.eq('recipient_type', filters.recipientType);
  if (filters.courseId) q = q.eq('course_id', filters.courseId);
  const start = periodStartIso(filters.from);
  if (start) q = q.gte('sent_at', start);
  const end = periodEndExclusiveIso(filters.to);
  if (end) q = q.lt('sent_at', end);
  const pattern = subjectPattern(filters.search);
  if (pattern) q = q.ilike('subject', pattern);
  return q;
}

/** Inclusive row range for `.range()` for a zero-based page. */
export function pageRange(page: number, pageSize = HISTORY_PAGE_SIZE): [number, number] {
  const from = Math.max(0, page) * pageSize;
  return [from, from + pageSize - 1];
}

export function pageCount(total: number, pageSize = HISTORY_PAGE_SIZE): number {
  return Math.max(1, Math.ceil(total / pageSize));
}

/** Postgres 42703 (undefined column) or PostgREST's schema-cache error: the migration is missing. */
export function isMissingColumnError(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false;
  return error.code === '42703' || error.code === 'PGRST204' || /column .* does not exist/i.test(error.message ?? '');
}

/** Recipient types the send form can show. */
export const FORM_RECIPIENT_TYPES = ['all', 'all_including_leads', 'course', 'campaign_leads'] as const;
export type FormRecipientType = (typeof FORM_RECIPIENT_TYPES)[number];

/**
 * Recipients to preselect when a logged email is reused, or null to leave the choice empty so the admin
 * has to pick. Only a choice that can be restored exactly is preselected: a type the form does not have
 * (participants, campaign segments), a course mail without its course and a campaign-lead mail (the log
 * does not keep the campaign, and without it the form would target every lead) are left empty.
 */
export function reuseRecipientType(value: string, courseId: string | null): FormRecipientType | null {
  if (value === 'all' || value === 'all_including_leads') return value;
  if (value === 'course' && courseId) return 'course';
  return null;
}
