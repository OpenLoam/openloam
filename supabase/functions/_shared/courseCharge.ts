import { serviceCouponDescription, serviceLineAmountCents } from './serviceCharge.ts';
import { stripeCheckoutTax, type TaxProfile } from './taxProfile.ts';
import { siteUrlFor, type SiteLang } from './sitePaths.ts';

/**
 * The parameters for `stripe.checkout.sessions.create` for a course or bundle purchase.
 *
 * Same model as services: the coupon discount is only computed by the platform (`validate_coupon`,
 * rounds down) and Stripe gets the finished final price as the line amount. The session never gets
 * `discounts`/`allow_promotion_codes`, otherwise Stripe's own percentage rounding could differ by 1 öre from
 * what was shown (333.33 SEK with 15 % ⇒ 283.34 SEK on the page but 283.33 SEK at Stripe).
 * Companies pay the net price (excl. tax) and tax is added on top as for services: the same
 * helper (`serviceLineAmountCents`), so card and invoice give the same amount.
 */
export interface CourseSessionInput {
  itemName: string;
  currency: string; // lower case, as Stripe wants
  userId: string;
  userEmail: string | undefined;
  courseId: string;
  cohortId: string;
  purchaseType: 'course' | 'bundle';
  basePriceCents: number;
  finalPriceCents: number;
  couponCode: string | null;
  courseSlug: string;
  siteUrl: string;
  /** The buyer's language: return addresses and Stripe's own language. Omitted ⇒ Swedish. */
  lang?: SiteLang;
  /** The language of the pages the buyer returns to, any installed one; left out ⇒ `lang`. */
  pageLang?: string;
  taxProfile: TaxProfile;
  /** Company customer: base/final are net prices (excl. tax). Omitted ⇒ private. */
  isCompany?: boolean;
}

/**
 * The amounts stored in `payments` and charged by Stripe: list, final and discount, all on
 * the same basis as the line amount (company: the net plus added tax, private: the price as listed).
 */
export function courseChargeAmounts(baseCents: number, finalCents: number, isCompany: boolean, p: TaxProfile) {
  const original = serviceLineAmountCents(baseCents, isCompany, p);
  const charged = serviceLineAmountCents(finalCents, isCompany, p);
  return { originalCents: original, chargedCents: charged, discountCents: original - charged };
}

export function buildCourseSessionParams(i: CourseSessionInput) {
  const isCompany = i.isCompany === true;
  const { automaticTax, taxBehavior } = stripeCheckoutTax(i.taxProfile);
  const description = i.couponCode
    ? serviceCouponDescription(i.couponCode, i.basePriceCents, i.finalPriceCents, isCompany, i.currency, i.taxProfile)
    : undefined;

  return {
    mode: 'payment' as const,
    customer_email: i.userEmail,
    automatic_tax: { enabled: automaticTax },
    line_items: [{
      price_data: {
        currency: i.currency,
        product_data: { name: i.itemName, ...(description ? { description } : {}) },
        unit_amount: serviceLineAmountCents(i.finalPriceCents, isCompany, i.taxProfile),
        ...(taxBehavior ? { tax_behavior: taxBehavior } : {}),
      },
      quantity: 1,
    }],
    metadata: {
      user_id: i.userId,
      course_id: i.courseId,
      cohort_id: i.cohortId,
      purchase_type: i.purchaseType,
      customer_type: isCompany ? 'company' : 'private',
      ...(i.couponCode ? { coupon_code: i.couponCode } : {}),
    },
    success_url: siteUrlFor(i.siteUrl, 'appCourse', i.pageLang ?? i.lang ?? 'sv', i.courseSlug) + '?payment=success',
    cancel_url: siteUrlFor(i.siteUrl, 'courses', i.pageLang ?? i.lang ?? 'sv', i.courseSlug) + '?payment=cancelled',
    locale: i.lang ?? 'sv',
  };
}
