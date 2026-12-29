import { describe, it, expect, vi, beforeEach } from 'vitest';

const h = vi.hoisted(() => ({ del: vi.fn(), calls: [] as unknown[] }));
vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    from: (table: string) => ({
      delete: () => ({ eq: (...eq: unknown[]) => { h.calls.push([table, ...eq]); return { select: h.del }; } }),
    }),
  },
}));

import { deletePurchasableItem } from './purchasedItemDeletion';

beforeEach(() => { h.calls = []; h.del.mockReset(); });

describe('deletePurchasableItem', () => {
  it('reports success only when a row was deleted', async () => {
    h.del.mockResolvedValue({ data: [{ id: 'x' }], error: null });
    expect(await deletePurchasableItem('services', 'x')).toEqual({ status: 'deleted' });
    expect(h.calls).toEqual([['services', 'id', 'x']]);
    expect(await deletePurchasableItem('events', 'y')).toEqual({ status: 'deleted' });
    expect(h.calls[1]).toEqual(['events', 'id', 'y']);
    h.del.mockResolvedValue({ data: [], error: null });
    expect(await deletePurchasableItem('courses', 'x')).toEqual({ status: 'not_deleted' });
  });

  it.each(['has_purchases', 'has_open_payment'])('recognises the hint %s', async (hint) => {
    h.del.mockResolvedValue({ data: null, error: { code: 'P0001', message: 'refused', hint } });
    expect(await deletePurchasableItem('courses', 'x')).toEqual({ status: 'blocked', reason: hint });
  });

  it('passes on other errors, also when the call itself fails', async () => {
    h.del.mockResolvedValue({ data: null, error: { code: '42501', message: 'permission denied', hint: null } });
    expect(await deletePurchasableItem('courses', 'x')).toEqual({ status: 'error', message: 'permission denied' });
    h.del.mockRejectedValue(new Error('offline'));
    expect(await deletePurchasableItem('courses', 'x')).toEqual({ status: 'error', message: 'offline' });
  });
});
