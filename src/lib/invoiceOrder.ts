import { siteConfig } from '@/config/site';
import { supabase } from '@/integrations/supabase/client';
import { companyNetPriceCents, priceExclTax, taxApplies, type TaxProfile } from '@/lib/taxProfile';

/**
 * Invoice order for business customers (services and courses). The validation mirrors
 * supabase/functions/_shared/invoiceOrder.ts (the server decides, this is only quick feedback) —
 * keep in sync. The error codes are translated in the form.
 */
export type InvoiceFormValues = {
  name: string;
  orgNr: string;
  address: string;
  email: string;
  reference: string;
};

export type InvoiceFieldError =
  | 'invalid_company_name' | 'invalid_org_nr' | 'invalid_address' | 'invalid_email' | 'invalid_reference';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const SE_ORG_RE = /^(\d{6}-?\d{4}|SE\d{10}01)$/i;
const OTHER_ORG_RE = /^[A-Za-z0-9][A-Za-z0-9 .\-/]{2,38}[A-Za-z0-9]$/;

export function isValidOrgNr(value: string, country: string): boolean {
  if (country.toUpperCase() === 'SE') return SE_ORG_RE.test(value.replace(/\s/g, ''));
  return OTHER_ORG_RE.test(value);
}

/** Empty object = everything valid. The key is the field, the value the error code. */
export function validateInvoiceForm(v: InvoiceFormValues, p: TaxProfile): Partial<Record<keyof InvoiceFormValues, InvoiceFieldError>> {
  const errors: Partial<Record<keyof InvoiceFormValues, InvoiceFieldError>> = {};
  const name = v.name.trim();
  const orgNr = v.orgNr.trim();
  const address = v.address.trim();
  const email = v.email.trim();
  if (name.length < 2 || name.length > 200) errors.name = 'invalid_company_name';
  if (orgNr.length > 40 || !isValidOrgNr(orgNr, p.country)) errors.orgNr = 'invalid_org_nr';
  if (address.length < 5 || address.length > 500) errors.address = 'invalid_address';
  if (email.length > 254 || !EMAIL_RE.test(email)) errors.email = 'invalid_email';
  if (v.reference.trim().length > 100) errors.reference = 'invalid_reference';
  return errors;
}

/** Tax and total for a net amount (öre), with the tax profile's rate. */
export function invoiceAmounts(netCents: number, p: TaxProfile) {
  const taxRate = taxApplies(p) ? p.rate : 0;
  const taxCents = Math.round(netCents * taxRate / 100);
  return { netCents, taxRate, taxCents, grossCents: netCents + taxCents };
}

/** The profile's saved company details → form values (missing columns ⇒ empty). */
export function formValuesFromProfile(profile: Record<string, unknown> | null | undefined): InvoiceFormValues {
  const s = (k: string) => (typeof profile?.[k] === 'string' ? (profile[k] as string) : '');
  return {
    name: s('company_name'),
    orgNr: s('company_org_nr'),
    address: s('invoice_address'),
    email: s('invoice_email'),
    reference: s('invoice_reference'),
  };
}

/** What is ordered: a service, or a course with a cohort (course + coaching = purchaseType 'bundle'). */
export type InvoiceTarget =
  | { kind: 'service'; serviceId: string }
  | { kind: 'course'; courseId: string; cohortId: string; purchaseType?: 'course' | 'bundle' };

/** Request body to create-invoice-order for the item (without coupon and company details). */
export function invoiceTargetBody(target: InvoiceTarget): Record<string, string> {
  return target.kind === 'service'
    ? { serviceId: target.serviceId }
    : { courseId: target.courseId, cohortId: target.cohortId, purchaseType: target.purchaseType ?? 'course' };
}

/** The server's error codes that the form has a text of its own for (invoiceErrors.<code>). */
export const KNOWN_INVOICE_ERRORS = [
  'payments_disabled', 'nothing_to_invoice', 'company_not_domestic', 'session_expired',
  'invalid_company_name', 'invalid_org_nr', 'invalid_address', 'invalid_email', 'invalid_reference',
  'already_enrolled', 'enrollment_removed', 'checkout_in_progress', 'cohort_full', 'invalid_cohort',
] as const;

/** `error` is the server's error code (empty on ok), `body` the whole answer (functionErrorText). */
export type InvoiceOrderResult = { ok: boolean; error: string; status: number; body?: unknown };

/** Calls the edge function create-invoice-order with the user's fresh token. */
export async function submitInvoiceOrder(input: {
  target: InvoiceTarget;
  couponCode?: string;
  values: InvoiceFormValues;
}): Promise<InvoiceOrderResult> {
  const { data: refreshData, error: refreshErr } = await supabase.auth.refreshSession();
  if (refreshErr || !refreshData.session) return { ok: false, error: 'session_expired', status: 401 };
  const res = await fetch(`${siteConfig.supabase.url}/functions/v1/create-invoice-order`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${refreshData.session.access_token}`,
      'Content-Type': 'application/json',
      apikey: siteConfig.supabase.anonKey,
    },
    body: JSON.stringify({
      ...invoiceTargetBody(input.target),
      couponCode: input.couponCode,
      domesticConfirmed: true,
      company: input.values,
    }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) return { ok: false, error: [body?.code, body?.error].find((c) => typeof c === 'string') ?? 'unknown', status: res.status, body };
  return { ok: true, error: '', status: res.status };
}

/**
 * The company's net price (öre, excl. tax) before coupon for a course, or null without a payment price. Mirrors
 * `courseCompanyBasePriceCents` in supabase/functions/_shared/coursePricing.ts (the server recalculates): own
 * company price if set, otherwise the net from the private price; package with coaching the net from the package price.
 */
export function courseCompanyNetCents(
  course: { price_cents: number | null; price_company_cents?: number | null; coaching_price_cents: number | null },
  purchaseType: 'course' | 'bundle',
  p: TaxProfile,
): number | null {
  const cents = purchaseType === 'bundle'
    ? (course.coaching_price_cents && course.coaching_price_cents > 0 ? priceExclTax(course.coaching_price_cents, p) : null)
    : companyNetPriceCents(course.price_cents, course.price_company_cents ?? null, p);
  return cents && cents > 0 ? cents : null;
}

/**
 * The price the course page shows for the chosen customer type: private ⇒ the price as it reads, company ⇒ the net price
 * excl. tax (`basis: 'excl'`), for both card and invoice. The same value the server charges before tax.
 * Course without a price ⇒ 0.
 */
export function coursePagePrice(
  course: { price_cents: number | null; price_company_cents?: number | null; coaching_price_cents: number | null },
  purchaseType: 'course' | 'bundle',
  isCompany: boolean,
  p: TaxProfile,
): { cents: number; basis: 'excl' | undefined } {
  if (isCompany) return { cents: courseCompanyNetCents(course, purchaseType, p) ?? 0, basis: 'excl' };
  return { cents: (purchaseType === 'bundle' ? course.coaching_price_cents : course.price_cents) ?? 0, basis: undefined };
}
