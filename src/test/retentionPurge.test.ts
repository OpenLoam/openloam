import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { RETENTION } from '@/lib/privacyPolicy';
import { isPastSignupRetention } from '@/lib/signupRetention';

// The fixed periods are written in three places: RETENTION (shown in the privacy policy), the latest
// migration that defines what has expired, and the read-only count that is run before the migration.
const SUPABASE = join(__dirname, '../../supabase');
const migrations = readdirSync(join(SUPABASE, 'migrations')).filter((f) => f.endsWith('.sql')).sort()
  .map((f) => readFileSync(join(SUPABASE, 'migrations', f), 'utf8'));
const preview = readFileSync(join(SUPABASE, 'retention_preview.sql'), 'utf8');

function block(sql: string, name: string): string {
  const m = sql.match(new RegExp(`-- <expired ${name}>\\n([\\s\\S]*?)-- </expired ${name}>`));
  if (!m) throw new Error(`No marked query for ${name}`);
  return m[1];
}
const latest = (fn: string) =>
  migrations.filter((sql) => sql.includes(`CREATE OR REPLACE FUNCTION public.${fn}(`)).at(-1) ?? '';

describe('retention periods in the database', () => {
  const signups = block(latest('_expired_event_signups'), 'event sign-ups');
  const bookings = block(latest('_expired_service_bookings'), 'service bookings');

  it('are the same as in RETENTION', () => {
    expect(signups.match(/interval '[^']*'/g)).toEqual([`interval '${RETENTION.eventMonths} months'`]);
    expect(bookings.match(/interval '[^']*'/g)).toEqual([`interval '${RETENTION.bookingYears} years'`]);
  });

  it('are counted in the same way by the preview', () => {
    expect(block(preview, 'event sign-ups')).toBe(signups);
    expect(block(preview, 'service bookings')).toBe(bookings);
  });

  it('are still used by the latest purge_expired_data()', () => {
    const purge = latest('purge_expired_data');
    expect(purge).toContain('FROM public._expired_event_signups()');
    expect(purge).toContain('FROM public._expired_service_bookings()');
  });

  // An event can be deleted when the purge has taken its purchases, and not before.
  it('call the same sign-ups purchases as the refusal to delete their event', () => {
    const oneLine = (sql: string) => sql.replace(/\s+/g, ' ').trim();
    // Nor can such a sign-up be removed on its own.
    const kept = ['keep_purchased_item', 'keep_purchased_signup'].map((fn) => latest(fn).split(`CREATE OR REPLACE FUNCTION public.${fn}(`)[1]
      .match(/-- <purchased sign-up>\s+AND ([\s\S]*?)-- <\/purchased sign-up>/)![1]);
    const purge = signups.match(/SELECT s\.id,([\s\S]*?) AS is_purchase/);
    for (const rule of kept) expect(oneLine(rule)).toBe(oneLine(purge![1]));
  });

  it('the preview only reads', () => {
    const code = preview.replace(/--[^\n]*/g, '').replace(/'[^']*'/g, "''");
    expect(code.trim()).toMatch(/^WITH /);
    expect(code.match(/;/g)).toHaveLength(1);
    expect(code).not.toMatch(/\b(insert|update|delete|truncate|drop|alter|create|grant|call|do)\b/i);
  });
});

describe('isPastSignupRetention', () => {
  const now = new Date('2026-12-24T12:00:00Z');
  it('is true only after the limit, like the purge', () => {
    expect(isPastSignupRetention('2025-12-23', now)).toBe(true);
    expect(isPastSignupRetention('2025-12-24', now)).toBe(false);
    expect(isPastSignupRetention('2027-01-01', now)).toBe(false);
  });
  it('uses the date in Stockholm', () => {
    expect(isPastSignupRetention('2025-12-24', new Date('2026-12-24T23:30:00Z'))).toBe(true);
  });
});
