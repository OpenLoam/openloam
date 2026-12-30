import { beforeEach, describe, expect, it, vi } from 'vitest';

let answer: { data: unknown; error: unknown };
const from = vi.fn(() => ({ select: () => ({ not: () => Promise.resolve(answer) }) }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: { from: (...a: unknown[]) => from(...(a as [])) } }));

import { withEarlierEventNames } from './earlierEventPurchases';

const payment = (stripe_session_id: string | null, item_title: string | null, purchase_type = 'event') =>
  ({ id: `${stripe_session_id}`, stripe_session_id, item_title, purchase_type });

beforeEach(() => {
  from.mockClear();
  answer = {
    data: [{
      event_date: '2027-02-01', events: { title: 'Evening class' },
      earlier_purchases: [{ stripe_session_id: 'cs_first' }, { stripe_session_id: 'cs_second' }],
    }],
    error: null,
  };
});

describe('withEarlierEventNames', () => {
  it('names the refunded payments of a date that was bought again', async () => {
    const rows = [payment('cs_third', 'Evening class (2027-02-01)'), payment('cs_second', null), payment('cs_first', null)];
    expect((await withEarlierEventNames(rows)).map((p) => p.item_title)).toEqual(Array(3).fill('Evening class (2027-02-01)'));
  });

  it('asks nothing when every event payment has a name', async () => {
    const rows = [payment('cs_third', 'Evening class (2027-02-01)'), payment('cs_course', null, 'course'), payment(null, null)];
    expect(await withEarlierEventNames(rows)).toBe(rows);
    expect(from).not.toHaveBeenCalled();
  });

  it('leaves a payment that is not found, and other kinds of payment, as they were', async () => {
    const rows = [payment('cs_unknown', null), payment('cs_first', null, 'course')];
    expect(await withEarlierEventNames(rows)).toEqual(rows);
  });

  it('shows the list as before when the column is missing or the values are broken', async () => {
    const rows = [payment('cs_first', null)];
    answer = { data: null, error: { code: '42703' } };
    expect(await withEarlierEventNames(rows)).toBe(rows);
    answer = { data: [{ event_date: '2027-02-01', events: null, earlier_purchases: [] }, { event_date: '2027-02-01', events: { title: 'X' }, earlier_purchases: [null, 'x', {}] }], error: null };
    expect(await withEarlierEventNames(rows)).toEqual(rows);
  });
});
