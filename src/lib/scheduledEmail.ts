/** Not sent if it is later than this; same limit as claim_scheduled_emails() (migration 20261223230000). */
export const MAX_DELAY_HOURS = 6;
const HOUR = 3_600_000;

export type ScheduledState = 'waiting' | 'missed' | 'sending' | 'interrupted' | 'sent' | 'failed' | 'cancelled';

/** What to tell the admin about a scheduled mailing or campaign email. */
export function scheduledState(row: { status?: string; send_at: string; claimed_at?: string | null }, now = Date.now()): ScheduledState {
  switch (row.status) {
    case 'sent': case 'failed': case 'cancelled': return row.status;
    // Cut off during the send: nobody knows who got it, and it is never repeated.
    case 'sending': return row.claimed_at && now - Date.parse(row.claimed_at) > HOUR ? 'interrupted' : 'sending';
    default: return now - Date.parse(row.send_at) > MAX_DELAY_HOURS * HOUR ? 'missed' : 'waiting';
  }
}

/** A time that can be chosen: valid and not already passed. */
export function isFutureLocal(value: string, now = Date.now()): boolean {
  const t = new Date(value).getTime();
  return !Number.isNaN(t) && t > now;
}

/** The time suggested for a new scheduled email: tomorrow at nine, so that nothing goes out by accident. */
export function suggestedSendAt(now = new Date()): Date {
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 9);
}
