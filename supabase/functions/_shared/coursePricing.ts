// Price and coupon calculation for courses (invoice and company card purchase). Everything is computed on
// the server; the client's amount is never used. Coupon types are shared with servicePricing.ts.
import { couponReason } from './couponReason.ts';
import { companyNetPriceCents, priceExclTax, type TaxProfile } from './taxProfile.ts';
import type { CouponOutcome, RpcClient } from './servicePricing.ts';

export type CoursePurchaseType = 'course' | 'bundle';

/** Unknown value ⇒ 'course' (as in create-checkout-session). */
export function parsePurchaseType(v: unknown): CoursePurchaseType {
  return v === 'bundle' ? 'bundle' : 'course';
}

/**
 * The company's net price (minor units, excl. tax) before coupon, or null when the course has no payment price.
 *  - course: own company price (already excl. tax) if set, otherwise the net from the private price (as services),
 *  - course + coaching: the net from the bundle price (no separate company price for the bundle).
 */
export function courseCompanyBasePriceCents(
  course: { price_cents: number | null; price_company_cents: number | null; coaching_price_cents: number | null },
  purchaseType: CoursePurchaseType,
  taxProfile: TaxProfile,
): number | null {
  const cents = purchaseType === 'bundle'
    ? (course.coaching_price_cents && course.coaching_price_cents > 0 ? priceExclTax(course.coaching_price_cents, taxProfile) : null)
    : companyNetPriceCents(course.price_cents, course.price_company_cents, taxProfile);
  return cents && cents > 0 ? cents : null;
}

/**
 * Base price (minor units) before coupon for the chosen customer type: private ⇒ price as listed (incl. tax per the profile),
 * company ⇒ net price excl. tax. Null when the course has no payment price.
 */
export function courseBasePriceCents(
  course: { price_cents: number | null; price_company_cents: number | null; coaching_price_cents: number | null },
  purchaseType: CoursePurchaseType,
  isCompany: boolean,
  taxProfile: TaxProfile,
): number | null {
  if (isCompany) return courseCompanyBasePriceCents(course, purchaseType, taxProfile);
  const cents = purchaseType === 'bundle' ? course.coaching_price_cents : course.price_cents;
  return cents && cents > 0 ? cents : null;
}

/**
 * Validates a coupon code against `validate_coupon` (course; customer type company by default, as the invoice flow). Empty code ⇒ null (no coupon).
 * The error messages are the same as the checkout function has.
 */
export async function validateCourseCoupon(
  supabase: RpcClient,
  input: { code: unknown; courseId: string; purchaseType: CoursePurchaseType; baseCents: number; isCompany?: boolean },
): Promise<CouponOutcome | null> {
  if (typeof input.code !== 'string' || input.code.trim() === '') return null;
  const code = input.code.trim().toUpperCase();

  const { data, error } = await supabase.rpc('validate_coupon', {
    p_code:          code,
    p_course_id:     input.courseId,
    p_purchase_type: input.purchaseType,
    p_amount_cents:  input.baseCents,
    p_customer_type: input.isCompany === false ? 'private' : 'company',
  });
  if (error) {
    console.error('validate_coupon error:', error);
    return { ok: false, status: 500, error: 'Fel vid validering av kupongkod.', errorCode: 'coupon_check_failed' };
  }
  const v = (Array.isArray(data) ? data[0] : data) as
    { valid?: boolean; error_message?: string; error_code?: string | null; discount_cents?: number; final_price_cents?: number; coupon_id?: string | null } | null | undefined;
  if (!v?.valid) {
    return { ok: false, status: 400, error: v?.error_message ?? 'Ogiltig kupongkod.', errorCode: couponReason(v?.error_code) };
  }
  return { ok: true, code, couponId: v.coupon_id ?? null, discountCents: v.discount_cents ?? 0, finalPriceCents: v.final_price_cents ?? input.baseCents };
}

/**
 * Course purchase by invoice: which enrollment statuses stop the order and with which error code.
 * Mirrors the database's create_course_invoice_order (which is the deciding check); used to give a
 * clear response before the price is computed.
 */
export function enrollmentBlocksInvoice(status: string | null | undefined): 'already_enrolled' | 'enrollment_removed' | null {
  if (status === 'free' || status === 'paid' || status === 'invoiced') return 'already_enrolled';
  if (status === 'removed') return 'enrollment_removed';
  return null;
}

/** The database error's hint (from create_course_invoice_order) → HTTP response. Unknown ⇒ null (generally 500). */
export function invoiceOrderErrorResponse(hint: string | null | undefined): { status: number; error: string } | null {
  switch (hint) {
    case 'already_enrolled': return { status: 400, error: 'already_enrolled' };
    case 'enrollment_removed': return { status: 403, error: 'enrollment_removed' };
    case 'checkout_in_progress': return { status: 409, error: 'checkout_in_progress' };
    case 'cohort_full': return { status: 403, error: 'cohort_full' };
    case 'cohort_mismatch': return { status: 400, error: 'invalid_cohort' };
    default: return null;
  }
}
