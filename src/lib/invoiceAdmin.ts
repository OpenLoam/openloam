// Invoices: row type and pure helpers for the admin list.
// The rows come from the view invoice_orders (service purchases from service_purchases and course purchases from enrollments +
// enrollment_invoices, with a snapshot of the invoice details). The view and the columns do not yet exist in the generated
// types, so the row is typed here. Status changes go only via the admin RPCs (see invoiceOrdersDb.ts).
/** instructor_fee = the instructor's summary of fees; not a sale, a row of its own in the statistics. */
export type InvoiceKind = 'service' | 'course' | 'instructor_fee';

export type InvoiceRow = {
  kind: InvoiceKind;
  /** 'service', 'course' or 'bundle' (course + coaching). */
  purchase_type: string;
  /** The service's or course's title (null for instructor fees). */
  item_title: string | null;
  /** Number of enrolments in an instructor summary (null for the others). Missing before migration 20261212120000. */
  fee_count?: number | null;
  /**
   * service_purchases.id for services, enrollment_invoices.id for courses. The first invoice of an enrolment has the
   * enrolment's id, later ones their own, so never use it to find the enrolment.
   */
  id: string;
  /** Null when the account is deleted. */
  user_id: string | null;
  /** Course id for course purchases (null for services and when the course is deleted). */
  course_id: string | null;
  created_at: string;
  payment_status: 'invoiced' | 'paid' | 'cancelled';
  currency_paid: string | null;
  invoice_company_name: string;
  invoice_org_nr: string;
  invoice_address: string;
  /** Null on course invoices whose account is deleted. */
  invoice_email: string | null;
  invoice_reference: string | null;
  invoice_number: string | null;
  invoice_sent_at: string | null;
  net_amount_cents: number;
  tax_rate: number;
  tax_amount_cents: number;
  tax_name: string | null;
  coupon_code: string | null;
  paid_at: string | null;
};


/** Display status: an unpaid invoice is "to invoice" until it has been marked as invoiced. */
export function invoiceStage(row: Pick<InvoiceRow, 'payment_status' | 'invoice_sent_at'>): 'toInvoice' | 'sent' | 'paid' | 'cancelled' {
  if (row.payment_status === 'paid') return 'paid';
  if (row.payment_status === 'cancelled') return 'cancelled';
  return row.invoice_sent_at ? 'sent' : 'toInvoice';
}

export function invoiceGrossCents(row: Pick<InvoiceRow, 'net_amount_cents' | 'tax_amount_cents'>): number {
  return row.net_amount_cents + row.tax_amount_cents;
}


export type PaidInvoiceStat = { amount_paid_cents: number | null; paid_at: string | null };
export type UnpaidInvoiceStat = { net_amount_cents: number | null; tax_amount_cents: number | null };

/** Paid invoice purchases as revenue: amount (net + tax) in total and since the start of the month. */
export function paidInvoiceRevenue(rows: PaidInvoiceStat[], monthStartIso: string) {
  let all = 0;
  let month = 0;
  let monthCount = 0;
  for (const r of rows) {
    const cents = r.amount_paid_cents ?? 0;
    all += cents;
    if (r.paid_at && r.paid_at >= monthStartIso) { month += cents; monthCount += 1; }
  }
  return { all, month, monthCount };
}

/** "Invoiced, unpaid": sum (net + tax) and count for status invoiced. */
export function unpaidInvoiceSummary(rows: UnpaidInvoiceStat[]) {
  return {
    count: rows.length,
    cents: rows.reduce((s, r) => s + (r.net_amount_cents ?? 0) + (r.tax_amount_cents ?? 0), 0),
  };
}

export type PaidInvoiceRow = PaidInvoiceStat & { invoice_company_name: string | null; purchase_type?: string | null };
export type PaymentsFilters = {
  type: string; customerType: string; status: string; search: string; dateFrom: string; dateTo: string;
};

/**
 * Paid invoice purchases that should be included in the Payments tab's total, with the tab's filters.
 * Invoice purchases are business customers and count as completed; the type is service, course or course + coaching
 * (`purchase_type`, if missing the row counts as a service); date = payment date; the free-text search matches
 * the company name (email is not in the row).
 */
export function filterPaidInvoices(rows: PaidInvoiceRow[], f: PaymentsFilters): { cents: number; count: number } {
  if (f.customerType !== 'all' && f.customerType !== 'company') return { cents: 0, count: 0 };
  if (f.status !== 'all' && f.status !== 'completed') return { cents: 0, count: 0 };
  const q = f.search.trim().toLowerCase();
  let cents = 0;
  let count = 0;
  for (const r of rows) {
    if (f.type !== 'all' && f.type !== (r.purchase_type ?? 'service')) continue;
    if (q && !(r.invoice_company_name ?? '').toLowerCase().includes(q)) continue;
    const day = r.paid_at ? r.paid_at.slice(0, 10) : '';
    if (f.dateFrom && (!day || day < f.dateFrom)) continue;
    if (f.dateTo && (!day || day > f.dateTo)) continue;
    cents += r.amount_paid_cents ?? 0;
    count += 1;
  }
  return { cents, count };
}
