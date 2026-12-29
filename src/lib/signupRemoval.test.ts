import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ select: vi.fn(), match: vi.fn(), left: vi.fn(), rpc: vi.fn() }));
vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    rpc: h.rpc,
    from: () => ({ delete: () => ({ match: (m: unknown) => { h.match(m); return { select: h.select }; } }), select: () => ({ match: h.left }) }),
  },
}));

import { isPurchasedSignup, removeEventSignup, signUpAgain } from './signupRemoval';

beforeEach(() => { vi.clearAllMocks(); h.left.mockResolvedValue({ data: [], error: null }); vi.spyOn(console, 'error').mockImplementation(() => {}); });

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
  it('counts a free sign-up that went back to its refunded purchase as removed', async () => {
    h.select.mockResolvedValue({ data: [], error: null });
    h.left.mockResolvedValue({ data: [{ payment_status: 'refunded' }], error: null });
    expect(await removeEventSignup({ id: 'x' })).toBe('removed');
    h.left.mockResolvedValue({ data: [{ payment_status: 'paid' }], error: null });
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

describe('signUpAgain', () => {
  it('tells a new sign-up from no refunded one, a refusal and a missing migration', async () => {
    h.rpc.mockResolvedValue({ data: true, error: null });
    expect(await signUpAgain('e1', '2026-12-30')).toEqual({ signedUp: true });
    expect(h.rpc).toHaveBeenCalledWith('sign_up_again', { p_event: 'e1', p_date: '2026-12-30' });
    h.rpc.mockResolvedValue({ data: false, error: null });
    expect(await signUpAgain('e1', '2026-12-30')).toEqual({ signedUp: false });
    h.rpc.mockResolvedValue({ data: null, error: { code: 'P0001', message: 'full', hint: 'event_full' } });
    expect(await signUpAgain('e1', '2026-12-30')).toEqual({ signedUp: false, hint: 'event_full', failed: true });
    h.rpc.mockResolvedValue({ data: null, error: { code: 'PGRST202', message: 'no function', hint: null } });
    expect(await signUpAgain('e1', '2026-12-30')).toEqual({ signedUp: false, hint: undefined, failed: false });
  });
});
