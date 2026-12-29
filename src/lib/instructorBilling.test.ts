import { describe, expect, it } from 'vitest';
import {
  DEFAULT_INSTRUCTOR_BILLING, feesByCourse, feesByInstructor, parseInstructorBilling, parseMajorAmount,
  feesReturnParam, safeCheckoutUrl, serializeInstructorBilling, statementAmounts, statementTotals, summarizeFees, type FeeRow,
} from './instructorBilling';

describe('parseInstructorBilling', () => {
  it('missing, broken or unknown version ⇒ off', () => {
    expect(parseInstructorBilling(null)).toEqual(DEFAULT_INSTRUCTOR_BILLING);
    expect(parseInstructorBilling('{trasig')).toEqual(DEFAULT_INSTRUCTOR_BILLING);
    expect(parseInstructorBilling('{"v":2,"enabled":true}')).toEqual(DEFAULT_INSTRUCTOR_BILLING);
    expect(parseInstructorBilling('[1]')).toEqual(DEFAULT_INSTRUCTOR_BILLING);
  });

  it('invalid fields ⇒ default values (like the SQL function)', () => {
    expect(parseInstructorBilling('{"v":1,"enabled":true,"feeCents":-5,"currency":"x","creditDays":900}')).toEqual({
      v: 1, enabled: true, feeCents: 0, currency: 'SEK', creditDays: 14, pricesIncludeTax: false,
    });
    expect(parseInstructorBilling('{"v":1,"enabled":"true","feeCents":1.5,"creditDays":1.5}').enabled).toBe(false);
    expect(parseInstructorBilling('{"v":1,"feeCents":1.5}').feeCents).toBe(0);
  });

  it('valid values and round trip', () => {
    const b = parseInstructorBilling('{"v":1,"enabled":true,"feeCents":15000,"currency":"eur","creditDays":0,"pricesIncludeTax":true}');
    expect(b).toEqual({ v: 1, enabled: true, feeCents: 15000, currency: 'EUR', creditDays: 0, pricesIncludeTax: true });
    expect(parseInstructorBilling(serializeInstructorBilling(b))).toEqual(b);
  });
});

describe('parseMajorAmount', () => {
  it('parses kronor with a dot or comma', () => {
    expect(parseMajorAmount('150')).toBe(15000);
    expect(parseMajorAmount('149,50')).toBe(14950);
    expect(parseMajorAmount(' 1 000 ')).toBe(100000);
    expect(parseMajorAmount('0')).toBe(0);
  });
  it('invalid ⇒ null', () => {
    expect(parseMajorAmount('')).toBeNull();
    expect(parseMajorAmount('-1')).toBeNull();
    expect(parseMajorAmount('1,234')).toBeNull();
    expect(parseMajorAmount('abc')).toBeNull();
    expect(parseMajorAmount('100001')).toBeNull();
  });
});

describe('statementAmounts (same as create_instructor_statement)', () => {
  it('excl. tax: the tax is added', () => {
    expect(statementAmounts(1500, 25, false)).toEqual({ netCents: 1500, taxCents: 375, totalCents: 1875 });
  });
  it('incl. tax: the net is calculated', () => {
    expect(statementAmounts(1000, 25, true)).toEqual({ netCents: 800, taxCents: 200, totalCents: 1000 });
  });
  it('no tax', () => {
    expect(statementAmounts(1000, 0, false)).toEqual({ netCents: 1000, taxCents: 0, totalCents: 1000 });
  });
});

const now = new Date('2026-12-12T12:00:00Z');
const daysAgo = (d: number) => new Date(now.getTime() - d * 86_400_000).toISOString();
const fee = (over: Partial<FeeRow>): FeeRow => ({
  id: Math.random().toString(36), course_id: 'k1', instructor_id: 'i1', amount_cents: 1000, currency: 'SEK',
  status: 'pending', created_at: daysAgo(20), ...over,
});

describe('summarizeFees', () => {
  it('splits pending after the credit period and counts the other statuses', () => {
    const s = summarizeFees([
      fee({}), fee({ created_at: daysAgo(14) }), fee({ created_at: daysAgo(3) }),
      fee({ status: 'billed' }), fee({ status: 'paid', amount_cents: 500 }), fee({ status: 'credited' }),
      fee({ currency: 'EUR' }),
    ], 'SEK', 14, now);
    expect(s.billable).toEqual({ count: 2, cents: 2000 });
    expect(s.waiting).toEqual({ count: 1, cents: 1000 });
    expect(s.billed).toEqual({ count: 1, cents: 1000 });
    expect(s.paid).toEqual({ count: 1, cents: 500 });
    expect(s.credited).toEqual({ count: 1, cents: 1000 });
  });

  it('credit period 0 ⇒ all pending can be summed', () => {
    expect(summarizeFees([fee({ created_at: now.toISOString() })], 'SEK', 0, now).billable.count).toBe(1);
  });
});

describe('feesByCourse and feesByInstructor', () => {
  it('groups and sorts', () => {
    const rows = [fee({ course_id: 'k1' }), fee({ course_id: 'k2' }), fee({ course_id: 'k2', instructor_id: 'i2' })];
    expect(feesByCourse(rows, 'SEK', 14, now).map((g) => [g.courseId, g.summary.billable.count])).toEqual([['k2', 2], ['k1', 1]]);
    expect(feesByInstructor(rows, 'SEK', 14, now).map((g) => [g.instructorId, g.summary.billable.count])).toEqual([['i1', 2], ['i2', 1]]);
  });
});

describe('statementTotals', () => {
  it('paid, unpaid, cancelled and card payment in progress (not counted)', () => {
    expect(statementTotals([
      { status: 'paid', net_amount_cents: 1500, tax_amount_cents: 375, amount_paid_cents: 1875 },
      { status: 'invoiced', net_amount_cents: 800, tax_amount_cents: 200, amount_paid_cents: null },
      { status: 'cancelled', net_amount_cents: 999, tax_amount_cents: 0, amount_paid_cents: null },
      { status: 'open', net_amount_cents: 777, tax_amount_cents: 0, amount_paid_cents: null },
    ])).toEqual({ paidCents: 1875, unpaidCents: 1000, unpaidCount: 1 });
  });
});

describe('card payment addresses', () => {
  it('safeCheckoutUrl only lets https through, without credentials', () => {
    expect(safeCheckoutUrl('https://checkout.stripe.com/c/pay/cs_1')).toBe('https://checkout.stripe.com/c/pay/cs_1');
    expect(safeCheckoutUrl('http://checkout.stripe.com/c')).toBeNull();
    expect(safeCheckoutUrl('javascript:alert(1)')).toBeNull();
    expect(safeCheckoutUrl('https://u:p@evil.example')).toBeNull();
    expect(safeCheckoutUrl(undefined)).toBeNull();
  });

  it('feesReturnParam only recognises paid and cancelled', () => {
    expect(feesReturnParam('paid')).toBe('paid');
    expect(feesReturnParam('cancelled')).toBe('cancelled');
    expect(feesReturnParam('x')).toBeNull();
    expect(feesReturnParam(null)).toBeNull();
  });
});
