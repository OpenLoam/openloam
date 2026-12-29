import { describe, it, expect } from 'vitest';
import { enrollmentAction, needsRefundWarning } from './enrollmentRemoval';

describe('enrollmentAction', () => {
  it('offers removal for active enrollments', () => {
    expect(enrollmentAction('free')).toBe('remove');
    expect(enrollmentAction('paid')).toBe('remove');
    expect(enrollmentAction('invoiced')).toBe('remove');
  });
  it('offers restoration for removed ones', () => {
    expect(enrollmentAction('removed')).toBe('restore');
  });
  it('offers nothing for pending/failed/refunded or unknown status', () => {
    for (const s of ['pending', 'failed', 'refunded', 'cancelled', '', null, undefined]) {
      expect(enrollmentAction(s)).toBeNull();
    }
  });
});

describe('needsRefundWarning', () => {
  it('warns only when removing a paid enrollment', () => {
    expect(needsRefundWarning('remove', 'paid')).toBe(true);
    expect(needsRefundWarning('remove', 'free')).toBe(false);
    expect(needsRefundWarning('remove', 'invoiced')).toBe(false);
    expect(needsRefundWarning('restore', 'removed')).toBe(false);
  });
});
