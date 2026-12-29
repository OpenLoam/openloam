import { supabase } from '@/integrations/supabase/client';
import { readFunctionError } from '@/lib/functionError';

/**
 * Adding participants manually. The text from the dialog is parsed here; the server
 * (edge function enroll-participants) validates again and decides everything to do with permissions.
 */
export const MAX_ENTRIES_PER_CALL = 100;

export type ManualEntry = { email: string; name: string | null };

export type ManualEnrollStatus =
  | 'added' | 'invited' | 'already_enrolled' | 'removed' | 'checkout_pending' | 'cohort_full'
  | 'invalid' | 'failed';

export type ManualEnrollResult = { email: string; status: ManualEnrollStatus; mailFailed?: boolean };

const EMAIL_RE = /^[^\s@<>()",;]+@[^\s@<>()",;]+\.[^\s@<>()",;]+$/;

/**
 * One row per person. Accepts `email`, `email, name`, `name, email`, `name <email>` and
 * semicolon/tab as delimiters (CSV from spreadsheets). A header row without an email is skipped.
 * Duplicates are merged; rows where no email is found are returned in `invalid`.
 */
export function parseEntries(text: string): { entries: ManualEntry[]; invalid: string[] } {
  const entries: ManualEntry[] = [];
  const invalid: string[] = [];
  const seen = new Set<string>();
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;

    let email = '';
    let name = '';
    const angle = line.match(/^(.*)<([^>]+)>\s*$/);
    if (angle) {
      name = angle[1];
      email = angle[2];
    } else {
      const parts = line.split(/[,;\t]/).map((p) => p.trim()).filter(Boolean);
      const idx = parts.findIndex((p) => EMAIL_RE.test(p));
      if (idx >= 0) {
        email = parts[idx];
        name = parts.filter((_, i) => i !== idx).join(' ');
      } else if (/e-?post|e-?mail/i.test(line)) {
        continue; // header row
      }
    }

    email = email.trim().toLowerCase();
    name = name.trim().replace(/^["']|["']$/g, '').trim();
    if (!email || !EMAIL_RE.test(email)) { invalid.push(line); continue; }
    if (seen.has(email)) continue;
    seen.add(email);
    entries.push({ email, name: name ? name.slice(0, 120) : null });
  }
  return { entries, invalid };
}

export class ManualEnrollError extends Error {
  constructor(public code: string, public remaining?: number) { super(code); }
}

/** Calls the edge function; throws `ManualEnrollError` with the server's error code. */
export async function enrollParticipants(cohortId: string, entries: ManualEntry[]): Promise<ManualEnrollResult[]> {
  const { data, error } = await supabase.functions.invoke('enroll-participants', { body: { cohortId, entries } });
  if (error) {
    const { code, payload } = await readFunctionError(error);
    throw new ManualEnrollError(code, typeof payload.remaining === 'number' ? payload.remaining : undefined);
  }
  return (data?.results ?? []) as ManualEnrollResult[];
}

/** Count per outcome, for the summary in the dialog. */
export function summarize(results: ManualEnrollResult[]): Partial<Record<ManualEnrollStatus, number>> {
  const out: Partial<Record<ManualEnrollStatus, number>> = {};
  for (const r of results) out[r.status] = (out[r.status] ?? 0) + 1;
  return out;
}
