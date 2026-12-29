import { supabase } from '@/integrations/supabase/client';

export type ReviewQuote = { text: string; name: string; role: string; /** Not written on the site itself (email, LinkedIn, …). */ external: boolean };

const MAX_LENGTH = 280;

/** Cuts at a word, so that a long review fits in a quote. */
export function shortenQuote(text: string, max = MAX_LENGTH): string {
  const clean = text.trim();
  if (clean.length <= max) return clean;
  const cut = clean.slice(0, max);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(' '), max * 0.6)).replace(/[\s,.;:–-]+$/, '')}…`;
}

const PAIRS = ['""', '“”', '””', '„“', '„”', '»«', '«»', '»»'];

/** The block adds quotation marks itself: removes a pair around the whole text, and never one half of a pair. */
export function stripQuoteMarks(text: string): string {
  const clean = text.trim();
  if (clean.length < 2 || !PAIRS.includes(clean[0] + clean[clean.length - 1])) return clean;
  const [open, close] = [clean[0], clean[clean.length - 1]];
  const inner = clean.slice(1, -1);
  let depth = 1;
  for (const c of inner) {
    // The same mark at both ends says nothing about direction: another one inside means it is not one pair.
    if (c === close) depth -= 1; else if (c === open) depth += 1;
    if (depth === 0) return clean;
  }
  return depth === 1 ? inner.trim() : clean;
}

/**
 * Reviews a visitor can already read, newest first: approved, and about something published. An admin (and
 * the review's own author) can read more rows, so both are filtered here and not left to the row rules.
 * `about` = which modules are on; the others are left out before the newest ones are picked.
 */
export async function fetchReviewQuotes(about: { courses: boolean; services: boolean }): Promise<ReviewQuote[]> {
  if (!about.courses && !about.services) return [];
  const query = supabase
    .from('reviews')
    .select('review_text, display_name, display_title, source, courses(is_published), services(is_published)')
    .eq('status', 'approved')
    .not('review_text', 'is', null);
  if (!about.services) query.not('course_id', 'is', null);
  if (!about.courses) query.not('service_id', 'is', null);
  const { data, error } = await query
    .order('approved_at', { ascending: false, nullsFirst: false })
    .limit(50);
  if (error) throw error;
  return (data ?? [])
    .filter((r) => ((about.courses && r.courses?.is_published) || (about.services && r.services?.is_published)) && r.review_text.trim())
    .map((r) => ({
      text: shortenQuote(r.review_text),
      name: r.display_name ?? '',
      role: r.display_title ?? '',
      external: !!r.source && r.source !== 'platform',
    }));
}
