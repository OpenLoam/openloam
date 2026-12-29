import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { datetimeLocalToISO, toDatetimeLocal } from './datetimeLocal';
import { MAX_DELAY_HOURS, isFutureLocal, scheduledState, suggestedSendAt } from './scheduledEmail';

const NOW = Date.parse('2026-12-23T12:00:00Z');
const ago = (h: number) => new Date(NOW - h * 3_600_000).toISOString();

describe('scheduled emails', () => {
  it('tells waiting from missed, and sending from interrupted', () => {
    expect(scheduledState({ status: 'pending', send_at: ago(-1) }, NOW)).toBe('waiting');
    expect(scheduledState({ status: 'pending', send_at: ago(5) }, NOW)).toBe('waiting');
    expect(scheduledState({ status: 'pending', send_at: ago(7) }, NOW)).toBe('missed');
    expect(scheduledState({ status: 'sending', send_at: ago(1), claimed_at: ago(0.1) }, NOW)).toBe('sending');
    expect(scheduledState({ status: 'sending', send_at: ago(3), claimed_at: ago(2) }, NOW)).toBe('interrupted');
    expect(scheduledState({ status: 'sent', send_at: ago(99) }, NOW)).toBe('sent');
  });

  it('has the same limit as the database', () => {
    const sql = readFileSync('supabase/migrations/20261223230000_scheduled_emails.sql', 'utf8');
    expect([...sql.matchAll(/interval '(\d+) hours'/g)].map((m) => Number(m[1]))).toEqual([MAX_DELAY_HOURS, MAX_DELAY_HOURS]);
  });

  it('only accepts a time ahead, and suggests one', () => {
    expect(isFutureLocal('', NOW)).toBe(false);
    expect(isFutureLocal(toDatetimeLocal(new Date(NOW - 60_000)), NOW)).toBe(false);
    expect(isFutureLocal(toDatetimeLocal(suggestedSendAt(new Date(NOW))), NOW)).toBe(true);
  });

  it('keeps the time through load and save, whatever the time zone', () => {
    const iso = '2026-07-01T08:30:00.000Z';
    expect(datetimeLocalToISO(toDatetimeLocal(new Date(iso)))).toBe(iso);
  });
});
