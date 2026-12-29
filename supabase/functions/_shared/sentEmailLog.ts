/**
 * Writes a row to `sent_emails` with the `source` column.
 *
 * Edge functions are deployed on merge but migrations are run by hand afterwards, so the column may
 * not exist yet. When the insert fails because of an unknown column the row is written again
 * without `source`. Any other error is returned unchanged. Callers must never let a logging error
 * stop the actual send.
 */

export type SentEmailSource = 'manual' | 'campaign' | 'welcome' | 'automation';

export interface SentEmailRow {
  subject: string;
  html: string;
  from_name?: string | null;
  from_email?: string | null;
  recipient_type: string;
  course_id?: string | null;
  recipient_count: number;
  succeeded: number;
  failed: number;
  email_type: string;
  /** English version, only set when one was sent. Dropped when the columns do not exist yet. */
  subject_en?: string | null;
  html_en?: string | null;
  /** Further versions, `{ es: { subject, html } }`; only when some were sent (migration 20261229150000). */
  translations?: Record<string, { subject: string; html: string }>;
}

interface LogError { code?: string; message?: string }
interface LogResult { data: { id?: string } | null; error: LogError | null }

/** Minimal slice of the supabase-js client that is used here (so tests can fake it). */
export interface SentEmailClient {
  from(table: 'sent_emails'): {
    insert(row: Record<string, unknown>): {
      select(columns: string): { single(): PromiseLike<LogResult> };
    } & PromiseLike<LogResult>;
  };
}

/** True for "column does not exist" errors from Postgres (42703) or PostgREST's schema cache (PGRST204). */
export function isMissingSourceColumn(error: LogError | null | undefined): boolean {
  if (!error) return false;
  if (error.code === '42703' || error.code === 'PGRST204') return true;
  return /source|subject_en|html_en|translations/i.test(error.message ?? '') && /column/i.test(error.message ?? '');
}

/**
 * Inserts the log row. With `returnId` the new row's id comes back in `data.id`.
 * Returns the final result of the (possibly repeated) insert.
 */
export async function insertSentEmail(
  client: SentEmailClient,
  row: SentEmailRow,
  source: SentEmailSource,
  options: { returnId?: boolean } = {},
): Promise<LogResult> {
  const run = (payload: Record<string, unknown>): PromiseLike<LogResult> => {
    const q = client.from('sent_emails').insert(payload);
    return options.returnId ? q.select('id').single() : q;
  };
  // Attempts from most to least complete; each step drops columns a not-yet-run migration may lack.
  const { translations, ...known } = row;
  const { subject_en: _subjectEn, html_en: _htmlEn, ...withoutEnglish } = known;
  const attempts: Record<string, unknown>[] = [{ ...row, source }];
  if (translations) attempts.push({ ...known, source });
  if (_subjectEn !== undefined || _htmlEn !== undefined) attempts.push({ ...withoutEnglish, source });
  attempts.push({ ...withoutEnglish });
  let result = await run(attempts[0]);
  for (let i = 1; i < attempts.length && isMissingSourceColumn(result.error); i++) {
    console.warn('[sent_emails] column missing (migration not run yet), logging without it');
    result = await run(attempts[i]);
  }
  return result;
}
