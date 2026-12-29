import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ select: vi.fn(), match: vi.fn() }));
vi.mock('@/integrations/supabase/client', () => ({
  supabase: { from: () => ({ delete: () => ({ match: (m: unknown) => { h.match(m); return { select: h.select }; } }) }) },
}));

import { isPurchasedSignup, removeEventSignup } from './signupRemoval';

beforeEach(() => { vi.clearAllMocks(); vi.spyOn(console, 'error').mockImplementation(() => {}); });

describe('isPurchasedSignup', () => {
  const free = { payment_status: 'paid', amount_paid_cents: 0, stripe_session_id: null, withdrawal_consent_at: null };
  it('is false for free sign-ups and checkouts that are not paid', () => {
    expect(isPurchasedSignup(free)).toBe(false);
    expect(isPurchasedSignup({ ...free, payment_status: 'pending', stripe_session_id: 'cs_1' })).toBe(false);
  });
  it.each([
    { payment_status: 'refunded' }, { amount_paid_cents: 100 }, { withdrawal_consent_at: '2026-12-01' }, { stripe_session_id: 'cs_1' },
  ])('is true for %o', (part) => { expect(isPurchasedSignup({ ...free, ...part })).toBe(true); });
});

describe('removeEventSignup', () => {
  it('tells a removed row from one that was not', async () => {
    h.select.mockResolvedValue({ data: [{ id: 'x' }], error: null });
    expect(await removeEventSignup({ id: 'x' })).toBe('removed');
    expect(h.match).toHaveBeenCalledWith({ id: 'x' });
    h.select.mockResolvedValue({ data: [], error: null });
    expect(await removeEventSignup({ id: 'x' })).toBe('not_removed');
  });
  it('recognises the refusal, and other errors', async () => {
    h.select.mockResolvedValue({ data: null, error: { code: 'P0001', message: 'kept', hint: 'signup_purchased' } });
    expect(await removeEventSignup({ id: 'x' })).toBe('purchased');
    h.select.mockResolvedValue({ data: null, error: { code: 'P0001', message: 'open', hint: 'signup_open_payment' } });
    expect(await removeEventSignup({ id: 'x' })).toBe('open_payment');
    h.select.mockResolvedValue({ data: null, error: { code: '42501', message: 'denied', hint: null } });
    expect(await removeEventSignup({ id: 'x' })).toBe('error');
    h.select.mockRejectedValue(new Error('offline'));
    expect(await removeEventSignup({ id: 'x' })).toBe('error');
  });
});
