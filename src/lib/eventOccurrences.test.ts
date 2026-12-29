import { describe, expect, it } from 'vitest';
import { allOccurrences, getNextOccurrences, hasEnded, lastOccurrenceDate, stockholmDate } from './eventOccurrences';

const base = {
  event_type: 'recurring',
  recurrence_rule: 'biweekly',
  start_time: '2026-11-10T14:30:00+00:00', // tis 10 nov 15:30 Stockholm
};

const dates = (ds: Date[]) => ds.map(stockholmDate);

describe('eventOccurrences', () => {
  it('continues indefinitely without an end', () => {
    expect(lastOccurrenceDate(base)).toBeNull();
    expect(dates(getNextOccurrences(base, 3, new Date('2026-11-01')))).toEqual(['2026-11-10', '2026-11-24', '2026-12-08']);
  });

  it('ends on a date (inclusive)', () => {
    const e = { ...base, recurrence_until: '2026-11-30' };
    expect(dates(allOccurrences(e))).toEqual(['2026-11-10', '2026-11-24']);
    expect(dates(getNextOccurrences(e, 5, new Date('2026-11-11')))).toEqual(['2026-11-24']);
  });

  it('ends after a number of occurrences', () => {
    const e = { ...base, recurrence_rule: 'weekly', recurrence_count: 3 };
    expect(lastOccurrenceDate(e)).toBe('2026-11-24');
    expect(dates(allOccurrences(e))).toEqual(['2026-11-10', '2026-11-17', '2026-11-24']);
  });

  it('counts the series as ended after the last occurrence', () => {
    const e = { ...base, recurrence_count: 2 };
    expect(hasEnded(e, new Date('2026-11-20'))).toBe(false);
    expect(hasEnded(e, new Date('2026-11-25'))).toBe(true);
    expect(hasEnded(base, new Date('2030-01-01'))).toBe(false);
  });

  it('keeps the time of day across the daylight saving change', () => {
    const e = { ...base, recurrence_rule: 'weekly', start_time: '2026-10-20T14:30:00+00:00', recurrence_count: 2 };
    const [, second] = allOccurrences(e);
    expect(second.toLocaleTimeString('sv-SE', { timeZone: 'Europe/Stockholm', hour: '2-digit', minute: '2-digit' })).toBe('16:30');
  });
});
