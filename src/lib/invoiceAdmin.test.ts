import { describe, expect, it } from 'vitest';
import { filterPaidInvoices, invoiceGrossCents, invoiceStage, paidInvoiceRevenue, unpaidInvoiceSummary } from '@/lib/invoiceAdmin';

describe('invoiceStage', () => {
  it('unpaid without invoice date ⇒ to invoice, with date ⇒ invoiced', () => {
    expect(invoiceStage({ payment_status: 'invoiced', invoice_sent_at: null })).toBe('toInvoice');
    expect(invoiceStage({ payment_status: 'invoiced', invoice_sent_at: '2026-12-05' })).toBe('sent');
  });
  it('paid and cancelled', () => {
    expect(invoiceStage({ payment_status: 'paid', invoice_sent_at: '2026-12-05' })).toBe('paid');
    expect(invoiceStage({ payment_status: 'cancelled', invoice_sent_at: null })).toBe('cancelled');
  });
});

describe('invoiceGrossCents', () => {
  it('net plus tax', () => {
    expect(invoiceGrossCents({ net_amount_cents: 80000, tax_amount_cents: 20000 })).toBe(100000);
  });
});

describe('paidInvoiceRevenue', () => {
  const month = '2026-12-01T00:00:00.000Z';
  it('sums amounts in total and for the month', () => {
    const r = paidInvoiceRevenue([
      { amount_paid_cents: 100000, paid_at: '2026-12-02T10:00:00Z' },
      { amount_paid_cents: 50000, paid_at: '2026-11-20T10:00:00Z' },
      { amount_paid_cents: null, paid_at: null },
    ], month);
    expect(r).toEqual({ all: 150000, month: 100000, monthCount: 1 });
  });
  it('empty list', () => {
    expect(paidInvoiceRevenue([], month)).toEqual({ all: 0, month: 0, monthCount: 0 });
  });
});

describe('unpaidInvoiceSummary', () => {
  it('net plus tax and count', () => {
    expect(unpaidInvoiceSummary([
      { net_amount_cents: 80000, tax_amount_cents: 20000 },
      { net_amount_cents: 10000, tax_amount_cents: 0 },
    ])).toEqual({ count: 2, cents: 110000 });
    expect(unpaidInvoiceSummary([])).toEqual({ count: 0, cents: 0 });
  });
});

describe('filterPaidInvoices', () => {
  const rows = [
    { amount_paid_cents: 125000, paid_at: '2026-12-02T10:00:00Z', invoice_company_name: 'Acme AB' },
    { amount_paid_cents: 50000, paid_at: '2026-11-20T10:00:00Z', invoice_company_name: 'Beta AB' },
  ];
  const all = { type: 'all', customerType: 'all', status: 'all', search: '', dateFrom: '', dateTo: '' };
  it('counts all without a filter', () => {
    expect(filterPaidInvoices(rows, all)).toEqual({ cents: 175000, count: 2 });
  });
  it('default status completed is included', () => {
    expect(filterPaidInvoices(rows, { ...all, status: 'completed' }).count).toBe(2);
  });
  it('excluded for other types, private customers and other statuses', () => {
    expect(filterPaidInvoices(rows, { ...all, type: 'course' }).count).toBe(0);
    expect(filterPaidInvoices(rows, { ...all, customerType: 'private' }).count).toBe(0);
    expect(filterPaidInvoices(rows, { ...all, status: 'refunded' }).count).toBe(0);
  });
  it('the type filter follows the purchase type: course, course + coaching and service', () => {
    const mixed = [
      { amount_paid_cents: 100000, paid_at: '2026-12-02T10:00:00Z', invoice_company_name: 'A AB', purchase_type: 'service' },
      { amount_paid_cents: 200000, paid_at: '2026-12-02T10:00:00Z', invoice_company_name: 'B AB', purchase_type: 'course' },
      { amount_paid_cents: 300000, paid_at: '2026-12-02T10:00:00Z', invoice_company_name: 'C AB', purchase_type: 'bundle' },
    ];
    expect(filterPaidInvoices(mixed, all)).toEqual({ cents: 600000, count: 3 });
    expect(filterPaidInvoices(mixed, { ...all, type: 'service' })).toEqual({ cents: 100000, count: 1 });
    expect(filterPaidInvoices(mixed, { ...all, type: 'course' })).toEqual({ cents: 200000, count: 1 });
    expect(filterPaidInvoices(mixed, { ...all, type: 'bundle' })).toEqual({ cents: 300000, count: 1 });
    expect(filterPaidInvoices(mixed, { ...all, type: 'event' })).toEqual({ cents: 0, count: 0 });
  });
  it('period on payment date and search on company name', () => {
    expect(filterPaidInvoices(rows, { ...all, dateFrom: '2026-12-01' })).toEqual({ cents: 125000, count: 1 });
    expect(filterPaidInvoices(rows, { ...all, dateTo: '2026-11-30' })).toEqual({ cents: 50000, count: 1 });
    expect(filterPaidInvoices(rows, { ...all, search: 'beta' })).toEqual({ cents: 50000, count: 1 });
  });
});
