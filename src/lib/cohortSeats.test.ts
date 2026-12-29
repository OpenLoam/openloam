import { describe, it, expect } from 'vitest';
import { isCohortFullError, seatStatus } from './cohortSeats';

describe('seatStatus', () => {
  it('unlimited cap ⇒ never full, no count', () => {
    expect(seatStatus(null, 500)).toEqual({ isFull: false, spotsLeft: null });
  });
  it('counts free seats', () => {
    expect(seatStatus(10, 7)).toEqual({ isFull: false, spotsLeft: 3 });
  });
  it('full at the cap and when overbooked (never negative)', () => {
    expect(seatStatus(10, 10)).toEqual({ isFull: true, spotsLeft: 0 });
    expect(seatStatus(10, 12)).toEqual({ isFull: true, spotsLeft: 0 });
  });
});

describe('isCohortFullError', () => {
  it('recognizes the hint cohort_full', () => {
    expect(isCohortFullError({ hint: 'cohort_full', message: 'x' })).toBe(true);
    expect(isCohortFullError({ hint: 'event_full' })).toBe(false);
    expect(isCohortFullError(null)).toBe(false);
  });
});
