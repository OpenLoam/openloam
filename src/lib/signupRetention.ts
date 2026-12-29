import { stockholmDate } from '@/lib/eventOccurrences';
import { RETENTION } from '@/lib/privacyPolicy';

/**
 * True when event sign-ups for this date (YYYY-MM-DD) are past the retention period and may have been deleted
 * by `purge_expired_data()`. A count of 0 then says nothing about how many signed up.
 */
export function isPastSignupRetention(date: string, now = new Date()): boolean {
  const limit = new Date(`${stockholmDate(now)}T00:00:00Z`);
  limit.setUTCMonth(limit.getUTCMonth() - RETENTION.eventMonths);
  return date < limit.toISOString().slice(0, 10);
}
