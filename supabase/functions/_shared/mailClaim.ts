/**
 * "Send once" for mail that a signed-in user triggers: the welcome mail (one per enrolment) and the event
 * confirmation (one per sign-up, and a limit per person and day).
 *
 * The caller claims the mail right before it is sent and releases the claim if the provider refused it. The claim
 * is atomic in the database, so of several simultaneous calls only one sends. A function that is stopped between
 * the claim and the send leaves the mail unsent: a missing welcome mail is better than an unlimited number of them.
 * A network error counts as "not sent" and is released, so in a rare case the same mail can arrive twice.
 *
 * Edge functions are deployed on merge but migrations are run by hand, so the column or the RPC (migration
 * 20261227140000) may not exist yet. The result is then `unavailable`: the caller sends anyway, but only for an
 * enrolment or sign-up that is a few minutes old.
 */
import type { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { ACTIVE_ENROLLMENT_STATUSES } from './enrollmentStatus.ts';

export type ClaimResult = 'claimed' | 'already_sent' | 'limit' | 'unavailable';

/** How old an enrolment or sign-up may be when the browser asks for its mail. */
export const FRESH_MS = 10 * 60 * 1000;

/** Created in the last ten minutes. The user can choose the time when creating the row, so the future does not count. */
export function isFresh(createdAt: string, now = Date.now()): boolean {
  const age = now - Date.parse(createdAt);
  return age <= FRESH_MS && age >= -60_000;
}

/** The column or function does not exist yet (Postgres, or PostgREST's schema cache). */
function notMigrated(error: { code?: string } | null): boolean {
  return ['42703', '42883', 'PGRST202', 'PGRST204'].includes(error?.code ?? '');
}

export async function claimWelcomeEmail(db: SupabaseClient, enrollmentId: string): Promise<ClaimResult> {
  const { data, error } = await db.from('enrollments')
    .update({ welcome_email_sent_at: new Date().toISOString() })
    .eq('id', enrollmentId)
    .in('payment_status', [...ACTIVE_ENROLLMENT_STATUSES])
    .is('welcome_email_sent_at', null)
    .select('id');
  if (notMigrated(error)) return 'unavailable';
  if (error) throw new Error(`claim welcome mail: ${error.message}`);
  return data?.length ? 'claimed' : 'already_sent';
}

export async function claimEventConfirmation(db: SupabaseClient, signupId: string): Promise<ClaimResult> {
  const { data, error } = await db.rpc('claim_event_confirmation', { p_signup: signupId });
  if (notMigrated(error)) return 'unavailable';
  if (error) throw new Error(`claim event confirmation: ${error.message}`);
  return data === 'claimed' || data === 'limit' ? data : 'already_sent';
}

/**
 * The mail was not sent: let a new attempt send it. Never throws. The attempt still counts towards the daily limit
 * for event confirmations.
 */
export async function releaseClaim(db: SupabaseClient, kind: 'welcome' | 'event', id: string): Promise<void> {
  const { error } = kind === 'welcome'
    ? await db.from('enrollments').update({ welcome_email_sent_at: null }).eq('id', id)
    : await db.from('event_signups').update({ confirmation_sent_at: null }).eq('id', id);
  if (error) console.error('Could not release the mail claim:', error.message);
}
