import { describe, it, expect } from 'vitest';
import { activeSignupDates, isActiveSignup, confirmationState } from './signupStatus';

describe('signupStatus', () => {
  it('counts only paid as enrollment', () => {
    expect(isActiveSignup({ payment_status: 'paid' })).toBe(true);
    expect(isActiveSignup({ payment_status: 'pending' })).toBe(false);
    expect(isActiveSignup({ payment_status: 'refunded' })).toBe(false);
    expect(isActiveSignup({ payment_status: null })).toBe(false);
  });

  it('filters dates by status', () => {
    const dates = activeSignupDates([
      { event_date: '2026-12-01', payment_status: 'paid' },
      { event_date: '2026-12-08', payment_status: 'refunded' },
      { event_date: '2026-12-15', payment_status: 'pending' },
    ]);
    expect([...dates]).toEqual(['2026-12-01']);
  });
});

describe('confirmationState', () => {
  const base = { awaiting: true, rowStatus: 'pending', elapsedMs: 0 };
  it('none when the card is not pending', () => {
    expect(confirmationState({ ...base, awaiting: false })).toBe('none');
    expect(confirmationState({ ...base, awaiting: false, rowStatus: 'paid' })).toBe('none');
  });
  it('confirming while the row is pending or missing', () => {
    expect(confirmationState(base)).toBe('confirming');
    expect(confirmationState({ ...base, rowStatus: null })).toBe('confirming');
    expect(confirmationState({ ...base, rowStatus: undefined, elapsedMs: 29_999 })).toBe('confirming');
  });
  it('confirmed when the row is paid, even after the time limit', () => {
    expect(confirmationState({ ...base, rowStatus: 'paid' })).toBe('confirmed');
    expect(confirmationState({ ...base, rowStatus: 'paid', elapsedMs: 60_000 })).toBe('confirmed');
  });
  it('delayed when the time has run out without paid', () => {
    expect(confirmationState({ ...base, elapsedMs: 30_000 })).toBe('delayed');
    expect(confirmationState({ ...base, rowStatus: null, elapsedMs: 45_000 })).toBe('delayed');
  });
  it('none for refunded', () => {
    expect(confirmationState({ ...base, rowStatus: 'refunded' })).toBe('none');
  });
});
