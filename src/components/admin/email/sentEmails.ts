import { supabase } from '@/integrations/supabase/client';
import type { Translations } from '@/lib/contentTranslations';
import {
  applyHistoryFilters, isMissingColumnError, pageRange,
  LIST_COLUMNS_BASE, LIST_COLUMNS_WITH_SOURCE,
  type FilterBuilder, type HistoryFilters,
} from '@/lib/emailHistory';

/** A row in the history list. No html: it is fetched on demand. */
export interface SentEmailListRow {
  id: string;
  subject: string;
  email_type: string;
  recipient_type: string;
  course_id: string | null;
  recipient_count: number;
  succeeded: number;
  failed: number;
  sent_at: string;
  /** Missing when the sent_emails.source migration has not been run. */
  source?: string;
}

/** A full row, fetched for preview and for reuse. */
export interface SentEmailFull extends SentEmailListRow {
  html: string;
  from_name: string | null;
  from_email: string | null;
  /** English version; missing/null when none was sent or the migration has not been run. */
  subject_en?: string | null;
  html_en?: string | null;
  /** Further versions, `{ es: { subject, html } }`; missing before migration 20261229150000. */
  translations?: Translations;
}

export interface SentEmailsPage {
  rows: SentEmailListRow[];
  total: number;
  sourceSupported: boolean;
}

interface PageResult {
  data: unknown[] | null;
  error: { code?: string; message?: string } | null;
  count: number | null;
}

/** The slice of the query builder used for the list (the generated types are too deep for a dynamic column list). */
interface ListQuery extends FilterBuilder<ListQuery> {
  order(column: string, options: { ascending: boolean }): ListQuery;
  range(from: number, to: number): PromiseLike<PageResult>;
}

// A missing source column is remembered for 10 minutes, so it costs one failed request rather than one
// per page, and a migration run meanwhile is picked up without a reload.
const SOURCE_RETRY_MS = 10 * 60 * 1000;
let sourceMissingSince: number | null = null;
const sourceColumnMissing = () => sourceMissingSince !== null && Date.now() - sourceMissingSince < SOURCE_RETRY_MS;

/** One page of the history, filtered in the database. Only the list columns are selected. */
export async function fetchSentEmailsPage(filters: HistoryFilters, page: number): Promise<SentEmailsPage> {
  const [from, to] = pageRange(page);
  const run = async (withSource: boolean) => {
    const columns: string = withSource ? LIST_COLUMNS_WITH_SOURCE : LIST_COLUMNS_BASE;
    const table = supabase.from('sent_emails') as unknown as {
      select(cols: string, options: { count: 'exact' }): ListQuery;
    };
    const filtered = applyHistoryFilters(table.select(columns, { count: 'exact' }), filters, withSource);
    return await filtered.order('sent_at', { ascending: false }).range(from, to);
  };

  let withSource = !sourceColumnMissing();
  let res = await run(withSource);
  if (res.error && withSource && isMissingColumnError(res.error)) {
    sourceMissingSince = Date.now();
    withSource = false;
    res = await run(false);
  }
  if (res.error) throw res.error;
  return {
    rows: (res.data ?? []) as SentEmailListRow[],
    total: res.count ?? 0,
    sourceSupported: withSource,
  };
}

/** The whole row including html, for preview and reuse. */
export async function fetchSentEmailFull(id: string): Promise<SentEmailFull> {
  const base = 'id, subject, html, from_name, from_email, email_type, recipient_type, course_id, recipient_count, succeeded, failed, sent_at';
  // The generated types lack subject_en/html_en, and the columns may be missing until the migration is run.
  const table = supabase.from('sent_emails') as unknown as {
    select(cols: string): {
      eq(col: string, value: string): { single(): PromiseLike<{ data: unknown; error: { code?: string; message?: string } | null }> };
    };
  };
  const run = (cols: string) => table.select(cols).eq('id', id).single();
  let res = await run(`${base}, subject_en, html_en, translations`);
  if (res.error && isMissingColumnError(res.error)) res = await run(`${base}, subject_en, html_en`);
  if (res.error && isMissingColumnError(res.error)) res = await run(base);
  if (res.error) throw res.error;
  return res.data as SentEmailFull;
}
