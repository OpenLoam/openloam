import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  FREEBIE_ENROLLMENT_STATUSES,
  SEAT_MISSING_STATUSES,
  isSeatMissing,
  parseFreebieEnrollmentStatus,
} from './freebieEnrollment';
import sv from '../../language-packs/sv/locales/kampanj.json';
import en from '@/i18n/locales/en/kampanj.json';

const root = resolve(__dirname, '../..');

describe('freebieEnrollment', () => {
  it('interprets only known outcomes', () => {
    expect(parseFreebieEnrollmentStatus('cohort_full')).toBe('cohort_full');
    expect(parseFreebieEnrollmentStatus('paid')).toBeNull();
    expect(parseFreebieEnrollmentStatus(null)).toBeNull();
    expect(parseFreebieEnrollmentStatus(3)).toBeNull();
  });

  it('missing seat = full, no cohort or error', () => {
    expect(isSeatMissing('cohort_full')).toBe(true);
    expect(isSeatMissing('no_cohort')).toBe(true);
    expect(isSeatMissing('failed')).toBe(true);
    expect(isSeatMissing('enrolled')).toBe(false);
    expect(isSeatMissing('already_enrolled')).toBe(false);
    expect(isSeatMissing('no_account')).toBe(false);
    expect(isSeatMissing(undefined)).toBe(false);
    expect(isSeatMissing('okänt')).toBe(false);
  });

  it('the list is in sync with the migration\'s CHECK and the edge function\'s type', () => {
    const sql = readFileSync(resolve(root, 'supabase/migrations/20261211140000_freebie_cohort_seats.sql'), 'utf8');
    const handler = readFileSync(resolve(root, 'supabase/functions/claim-campaign-freebie/handler.ts'), 'utf8');
    for (const status of FREEBIE_ENROLLMENT_STATUSES) {
      expect(sql).toContain(`'${status}'`);
      expect(handler).toContain(`'${status}'`);
    }
    const check = sql.match(/freebie_enrollment_status IN \(([\s\S]*?)\)\);/)?.[1] ?? '';
    const inCheck = [...check.matchAll(/'([a-z_]+)'/g)].map(m => m[1]).sort();
    expect(inCheck).toEqual([...FREEBIE_ENROLLMENT_STATUSES].sort());
  });

  it('has admin labels and public text in both languages', () => {
    for (const locale of [sv, en]) {
      for (const status of FREEBIE_ENROLLMENT_STATUSES) {
        expect(locale.admin.freebieIssues.reasons[status]).toBeTruthy();
      }
    }
    expect(SEAT_MISSING_STATUSES.every(s => FREEBIE_ENROLLMENT_STATUSES.includes(s))).toBe(true);
  });
});
