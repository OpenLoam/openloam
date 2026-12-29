import { describe, expect, it } from 'vitest';
import { getModuleAvailability } from './drip';

const now = new Date('2026-06-15T12:00:00Z');

describe('getModuleAvailability', () => {
  it('without drip and without a shared start the module is open', () => {
    expect(getModuleAvailability({}, '2026-06-01T00:00:00Z', null, 'cohort_start', now)).toEqual({ available: true, availableAt: null });
  });

  it('shared start: nothing opens before the start date', () => {
    const r = getModuleAvailability({}, '2026-06-01T00:00:00Z', '2026-07-01', 'cohort_start', now);
    expect(r.available).toBe(false);
    expect(r.availableAt?.toISOString()).toBe('2026-07-01T00:00:00.000Z');
  });

  it('shared start that has passed: open', () => {
    expect(getModuleAvailability({}, null, '2026-06-01', 'cohort_start', now).available).toBe(true);
  });

  it('individual start is not affected by the start date', () => {
    expect(getModuleAvailability({}, '2026-06-01T00:00:00Z', '2026-07-01', 'enrolled_at', now).available).toBe(true);
  });

  it('relative drip is still counted from the start', () => {
    const r = getModuleAvailability({ available_after_days: 7 }, null, '2026-06-10', 'cohort_start', now);
    expect(r.available).toBe(false);
  });
});
