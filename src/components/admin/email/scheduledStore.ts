import { supabase } from '@/integrations/supabase/client';
import type { Translations } from '@/lib/contentTranslations';
import { withoutMissingTranslations } from './templateStore';

/**
 * Scheduled mailings (`scheduled_emails`, migration 20261223230000), sent by the edge function
 * send-scheduled-emails. The table is not in the generated types until they are regenerated, hence the
 * local type and the untyped client.
 */
export const SCHEDULED_KEY = ['scheduled-emails'] as const;

export interface ScheduledInput {
  send_at: string;
  subject: string;
  html: string;
  subject_en: string;
  html_en: string;
  /** Missing before migration 20261229150000. */
  translations?: Translations;
  recipient_type: 'all' | 'all_including_leads' | 'course' | 'campaign_leads';
  course_id: string | null;
  campaign_id: string | null;
  from_name: string;
  from_email: string;
  email_type: string;
}

export interface ScheduledEmail extends ScheduledInput {
  id: string;
  status: 'pending' | 'sending' | 'sent' | 'failed';
  claimed_at: string | null;
  error: string | null;
}

type Result<T> = PromiseLike<{ data: T | null; error: { message: string; code?: string } | null }>;
interface Table {
  select(columns: string): { neq(c: string, v: string): { order(c: string): Result<ScheduledEmail[]> } };
  insert(row: Record<string, unknown>): Result<unknown>;
  update(row: Record<string, unknown>): { eq(c: string, v: string): { select(c: string): Result<{ id: string }[]> } };
  delete(): { eq(c: string, v: string): { select(c: string): Result<{ id: string }[]> } };
}
const table = () => (supabase as unknown as { from(name: string): Table }).from('scheduled_emails');

async function run<T>(q: Result<T>): Promise<T | null> {
  const { data, error } = await q;
  if (error) throw new Error(error.message);
  return data;
}

/** Everything except what has been sent, which is found in the history. */
export async function fetchScheduled(): Promise<ScheduledEmail[]> {
  return (await run(table().select('*').neq('status', 'sent').order('send_at'))) ?? [];
}

/** Returns false when the mailing can no longer be changed (it has gone out or is being sent). */
export async function saveScheduled(id: string | null, input: ScheduledInput): Promise<boolean> {
  if (!id) { await run(withoutMissingTranslations({ ...input }, (row) => table().insert(row))); return true; }
  return ((await run(withoutMissingTranslations({ ...input }, (row) => table().update(row).eq('id', id).select('id')))) ?? []).length > 0;
}

export async function deleteScheduled(id: string): Promise<boolean> {
  return ((await run(table().delete().eq('id', id).select('id'))) ?? []).length > 0;
}
