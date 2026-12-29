/**
 * Instructors as customers: fee per enrolment in courses with a billed instructor.
 * Stored as JSON in `admin_settings.instructor_billing` (`v: 1`). The table is publicly readable,
 * so only the price is here, never who pays what.
 *
 * The same rules as the SQL function `_instructor_billing()` (migration 20261212120000), keep in sync:
 * missing/broken/unknown version ⇒ off; feeCents integer 0–10 000 000 (otherwise 0); currency three letters
 * (otherwise SEK); creditDays integer 0–365 (otherwise 14); pricesIncludeTax only on an explicit true.
 */
export const INSTRUCTOR_BILLING_KEY = 'instructor_billing';
export const MAX_FEE_CENTS = 10_000_000;
export const MAX_CREDIT_DAYS = 365;

/** Query keys that are refetched after a new statement or when the admin changes one (prefix). */
export const FEE_QUERY_KEYS = [['instructor-fees'], ['instructor-statements'], ['admin-dash'], ['admin-invoices']] as const;

export type InstructorBilling = {
  v: 1;
  enabled: boolean;
  /** Default fee per enrolment in the smallest unit (öre). Own price per instructor: profiles.instructor_fee_cents. */
  feeCents: number;
  currency: string;
  /** Days after enrolment during which a removed or refunded enrolment is credited. */
  creditDays: number;
  /** true = the fee includes tax; false (default) = tax is added on top. */
  pricesIncludeTax: boolean;
};

export const DEFAULT_INSTRUCTOR_BILLING: InstructorBilling = {
  v: 1, enabled: false, feeCents: 0, currency: 'SEK', creditDays: 14, pricesIncludeTax: false,
};

const isInt = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v);

export function parseInstructorBilling(raw: string | null | undefined): InstructorBilling {
  if (!raw) return DEFAULT_INSTRUCTOR_BILLING;
  let p: unknown;
  try {
    p = JSON.parse(raw);
  } catch {
    return DEFAULT_INSTRUCTOR_BILLING;
  }
  if (!p || typeof p !== 'object' || Array.isArray(p) || (p as { v?: unknown }).v !== 1) return DEFAULT_INSTRUCTOR_BILLING;
  const o = p as Record<string, unknown>;
  const d = DEFAULT_INSTRUCTOR_BILLING;
  return {
    v: 1,
    enabled: o.enabled === true,
    feeCents: isInt(o.feeCents) && o.feeCents >= 0 && o.feeCents <= MAX_FEE_CENTS ? o.feeCents : 0,
    currency: typeof o.currency === 'string' && /^[A-Za-z]{3}$/.test(o.currency) ? o.currency.toUpperCase() : d.currency,
    creditDays: isInt(o.creditDays) && o.creditDays >= 0 && o.creditDays <= MAX_CREDIT_DAYS ? o.creditDays : d.creditDays,
    pricesIncludeTax: o.pricesIncludeTax === true,
  };
}

export function serializeInstructorBilling(b: InstructorBilling): string {
  return JSON.stringify({
    v: 1,
    enabled: !!b.enabled,
    feeCents: b.feeCents,
    currency: b.currency.toUpperCase(),
    creditDays: b.creditDays,
    pricesIncludeTax: !!b.pricesIncludeTax,
  });
}

/** Amount in whole units (e.g. "150" or "149,50") ⇒ the smallest unit. Invalid ⇒ null. */
export function parseMajorAmount(input: string): number | null {
  const s = input.trim().replace(/\s/g, '').replace(',', '.');
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return null;
  const cents = Math.round(Number(s) * 100);
  return cents <= MAX_FEE_CENTS ? cents : null;
}

/** Net and tax for a sum of fees, as create_instructor_statement calculates. */
export function statementAmounts(sumCents: number, taxRate: number, pricesIncludeTax: boolean) {
  const rate = Math.max(0, taxRate);
  if (pricesIncludeTax) {
    const net = Math.round(sumCents * 100 / (100 + rate));
    return { netCents: net, taxCents: sumCents - net, totalCents: sumCents };
  }
  const tax = Math.round(sumCents * rate / 100);
  return { netCents: sumCents, taxCents: tax, totalCents: sumCents + tax };
}

export type FeeStatus = 'pending' | 'credited' | 'billed' | 'paid';
export type FeeRow = {
  id: string;
  course_id: string | null;
  instructor_id: string | null;
  amount_cents: number;
  currency: string;
  status: FeeStatus;
  created_at: string;
};

export type FeeBucket = { count: number; cents: number };
export type FeeSummary = {
  /** pending and outside the credit period: included in the next statement. */
  billable: FeeBucket;
  /** pending within the credit period: credited if the enrolment is removed. */
  waiting: FeeBucket;
  billed: FeeBucket;
  paid: FeeBucket;
  credited: FeeBucket;
};

const empty = (): FeeBucket => ({ count: 0, cents: 0 });

/**
 * Summary of fee rows in one currency. The boundary for the credit period is the same as in
 * create_instructor_statement: created_at <= now − creditDays ⇒ can be summarised.
 */
export function summarizeFees(rows: FeeRow[], currency: string, creditDays: number, now: Date = new Date()): FeeSummary {
  const cutoff = now.getTime() - creditDays * 86_400_000;
  const s: FeeSummary = { billable: empty(), waiting: empty(), billed: empty(), paid: empty(), credited: empty() };
  for (const r of rows) {
    if (r.currency !== currency) continue;
    const bucket = r.status === 'pending'
      ? (new Date(r.created_at).getTime() <= cutoff ? s.billable : s.waiting)
      : s[r.status];
    bucket.count += 1;
    bucket.cents += r.amount_cents;
  }
  return s;
}

/** Fees per course (for the instructor's overview). Sorted with the most first. */
export function feesByCourse(rows: FeeRow[], currency: string, creditDays: number, now: Date = new Date()) {
  const groups = new Map<string | null, FeeRow[]>();
  for (const r of rows) {
    const list = groups.get(r.course_id) ?? [];
    list.push(r);
    groups.set(r.course_id, list);
  }
  return [...groups.entries()]
    .map(([courseId, list]) => ({ courseId, summary: summarizeFees(list, currency, creditDays, now) }))
    .sort((a, b) => (b.summary.billable.count + b.summary.waiting.count) - (a.summary.billable.count + a.summary.waiting.count));
}

/** Fees per instructor (the admin's overview). */
export function feesByInstructor(rows: FeeRow[], currency: string, creditDays: number, now: Date = new Date()) {
  const groups = new Map<string | null, FeeRow[]>();
  for (const r of rows) {
    const list = groups.get(r.instructor_id) ?? [];
    list.push(r);
    groups.set(r.instructor_id, list);
  }
  return [...groups.entries()].map(([instructorId, list]) => ({ instructorId, summary: summarizeFees(list, currency, creditDays, now) }));
}

export type StatementStat = { status: string; net_amount_cents: number; tax_amount_cents: number; amount_paid_cents: number | null };

/** Admin statistics: paid and unpaid statements (net + tax). */
export function statementTotals(rows: StatementStat[]) {
  let paidCents = 0;
  let unpaidCents = 0;
  let unpaidCount = 0;
  for (const r of rows) {
    if (r.status === 'paid') paidCents += r.amount_paid_cents ?? r.net_amount_cents + r.tax_amount_cents;
    // `open` = card payment in progress: not a debt until paid (if released, the fees go back to pending).
    else if (r.status === 'invoiced') {
      unpaidCents += r.net_amount_cents + r.tax_amount_cents;
      unpaidCount += 1;
    }
  }
  return { paidCents, unpaidCents, unpaidCount };
}

/** The address card payment sends the instructor to: https only, without credentials. */
export function safeCheckoutUrl(url: unknown): string | null {
  if (typeof url !== 'string') return null;
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && !u.username && !u.password ? u.toString() : null;
  } catch {
    return null;
  }
}

/** The return from Stripe (`?fees=paid|cancelled`). */
export function feesReturnParam(value: string | null): 'paid' | 'cancelled' | null {
  return value === 'paid' || value === 'cancelled' ? value : null;
}
