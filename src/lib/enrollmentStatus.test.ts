import { describe, expect, it } from 'vitest';
import { ACTIVE_ENROLLMENT_STATUSES, isActiveEnrollment } from './enrollmentStatus';

describe('enrollmentStatus', () => {
  it('counts free, paid and invoiced (invoice purchases) as active', () => {
    expect([...ACTIVE_ENROLLMENT_STATUSES]).toEqual(['free', 'paid', 'invoiced']);
    expect(isActiveEnrollment('free')).toBe(true);
    expect(isActiveEnrollment('paid')).toBe(true);
    expect(isActiveEnrollment('invoiced')).toBe(true);
  });

  it.each(['pending', 'failed', 'refunded', 'removed', 'cancelled', '', null, undefined])(
    'does not count %s as active',
    (status) => {
      expect(isActiveEnrollment(status)).toBe(false);
    },
  );
});
