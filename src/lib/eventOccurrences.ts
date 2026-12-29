/**
 * Occurrences of recurring events (`events`). The same step logic as
 * the SQL function `public.event_last_date` (migration 20261107100000):
 * every week = 7, every other week = 14, "once a month" = 28 days.
 */

export type RecurringEventFields = {
  event_type: 'single' | 'recurring' | string;
  recurrence_rule: string | null;
  start_time: string;
  recurrence_count?: number | null;
  recurrence_until?: string | null; // YYYY-MM-DD (Stockholm)
};

export function stepDays(rule: string | null): number {
  return rule === 'biweekly' ? 14 : rule === 'monthly' ? 28 : 7;
}

/** Calendar date (YYYY-MM-DD) in Stockholm time. */
export function stockholmDate(d: Date): string {
  return d.toLocaleDateString('sv-SE', { timeZone: 'Europe/Stockholm' });
}

/** Stockholm's UTC offset in minutes at the time `d` (60 winter time, 120 summer time). */
function stockholmOffsetMinutes(d: Date): number {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone: 'Europe/Stockholm',
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    })
      .formatToParts(d)
      .map((x) => [x.type, x.value]),
  );
  const asUtc = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute);
  return Math.round((asUtc - Math.floor(d.getTime() / 60000) * 60000) / 60000);
}

/** Adds days at the same clock time in Stockholm, independent of the browser's/server's time zone. */
function addDays(d: Date, days: number): Date {
  const n = new Date(d.getTime() + days * 86_400_000);
  return new Date(n.getTime() + (stockholmOffsetMinutes(d) - stockholmOffsetMinutes(n)) * 60_000);
}

/** Date of the last occurrence (YYYY-MM-DD, Stockholm), or null if the series does not end. */
export function lastOccurrenceDate(event: RecurringEventFields): string | null {
  const start = new Date(event.start_time);
  if (event.event_type !== 'recurring') return stockholmDate(start);
  if (event.recurrence_until) return event.recurrence_until;
  if (event.recurrence_count && event.recurrence_count > 0) {
    return stockholmDate(addDays(start, (event.recurrence_count - 1) * stepDays(event.recurrence_rule)));
  }
  return null;
}

/** All occurrences from the start to the end of the series (at most `limit`). */
export function allOccurrences(event: RecurringEventFields, limit = 200): Date[] {
  const start = new Date(event.start_time);
  if (event.event_type !== 'recurring') return [start];
  const last = lastOccurrenceDate(event);
  const step = stepDays(event.recurrence_rule);
  const dates: Date[] = [];
  let cursor = start;
  while (dates.length < limit && (last === null || stockholmDate(cursor) <= last)) {
    dates.push(cursor);
    cursor = addDays(cursor, step);
  }
  return dates;
}

/** The next `count` upcoming occurrences after `now` (empty list when the series is over). */
export function getNextOccurrences(event: RecurringEventFields, count = 3, now = new Date()): Date[] {
  if (event.event_type !== 'recurring') return [];
  const last = lastOccurrenceDate(event);
  const step = stepDays(event.recurrence_rule);
  let cursor = new Date(event.start_time);
  while (cursor <= now) cursor = addDays(cursor, step);
  const dates: Date[] = [];
  while (dates.length < count && (last === null || stockholmDate(cursor) <= last)) {
    dates.push(cursor);
    cursor = addDays(cursor, step);
  }
  return dates;
}

/** True when the series has an end and no more occurrences remain. */
export function hasEnded(event: RecurringEventFields, now = new Date()): boolean {
  if (event.event_type !== 'recurring') return new Date(event.start_time) < now;
  return getNextOccurrences(event, 1, now).length === 0;
}
