import { checkMinimumCharge } from './stripeMinimum.ts';

export interface CheckoutAmountInput {
  /** List price before coupon (minor units). */
  originalCents: number;
  /** Coupon discount (minor units); 0 without a coupon. */
  discountCents: number;
  /** Price after coupon (minor units) as computed by the platform. */
  finalCents: number;
  /** The amount that would actually be sent to Stripe (service: final price + added company VAT; course: final price). */
  chargedCents: number;
  /** Currency, lower or upper case. */
  currency: string;
  /** A coupon has contributed to the amount. */
  hasCoupon: boolean;
}

export type CheckoutAmountResult =
  | { ok: true; finalPriceCents: number; discountCents: number; roundedToFree: boolean }
  | { ok: false; error: 'amount_too_small' };

/**
 * The decision on Stripe's minimum amount, shared by the service and course checkouts.
 * A coupon that leaves 0 < charged < limit ⇒ free purchase (price 0, discount = list price). Without a coupon a
 * price under the limit is an incorrect price ⇒ `amount_too_small`, never free. Called before anything is incremented.
 */
export function resolveCheckoutAmount(i: CheckoutAmountInput): CheckoutAmountResult {
  const outcome = checkMinimumCharge(i.chargedCents, i.currency, i.hasCoupon);
  if (outcome === 'too_small') return { ok: false, error: 'amount_too_small' };
  if (outcome === 'round_to_free') {
    return { ok: true, finalPriceCents: 0, discountCents: i.originalCents, roundedToFree: true };
  }
  return { ok: true, finalPriceCents: i.finalCents, discountCents: i.discountCents, roundedToFree: false };
}
