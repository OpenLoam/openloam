import { describe, expect, it } from 'vitest';
import { isInvoicePendingError } from './checkoutErrors';

describe('isInvoicePendingError', () => {
  it('recognizes the error code', () => {
    expect(isInvoicePendingError({ error: 'invoice_pending' })).toBe(true);
  });
  it('rejects other responses', () => {
    expect(isInvoicePendingError({ error: 'cohort_full' })).toBe(false);
    expect(isInvoicePendingError(null)).toBe(false);
    expect(isInvoicePendingError('invoice_pending')).toBe(false);
    expect(isInvoicePendingError({})).toBe(false);
  });
});
