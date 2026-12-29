import { invoiceAmounts } from '@/lib/invoiceOrder';
import { roundsToFreeWithCoupon } from '@/lib/stripeMinimum';
import { taxApplies, type TaxProfile } from '@/lib/taxProfile';

/**
 * The amount the server sends to Stripe as the line amount (a mirror of `serviceChargeCents` in
 * supabase/functions/_shared/taxProfile.ts): tax is added here only for companies in the "prices incl. tax" mode;
 * in the excl. tax mode Stripe adds it afterwards. This is the amount compared with Stripe's minimum.
 */
export function serverLineAmountCents(priceCents: number, isCompany: boolean, p: TaxProfile): number {
  if (!taxApplies(p) || !p.pricesIncludeTax || !isCompany) return priceCents;
  return Math.round(priceCents * (1 + p.rate / 100));
}

/** The response from `validate_coupon` (a valid coupon). */
export type ValidCoupon = { discount_cents: number; final_price_cents: number };

/**
 * The price rows when a valid coupon is used. `originalCents`/`finalCents` are on the same basis as the page's
 * price (private: as it reads, company: the net excl. tax). `chargedCents` is what Stripe charges: for
 * companies the net plus tax according to the tax profile (the same rounding as `serviceChargeCents` on the server and
 * `invoiceAmounts` in the invoice form), for private the price as it reads. The final price always comes from
 * `final_price_cents`; no discount calculation of its own here, so that the display cannot drift from the server's.
 */
export function couponPriceBreakdown(
  originalCents: number,
  coupon: ValidCoupon,
  isCompany: boolean,
  p: TaxProfile,
  currency?: string | null,
) {
  const finalCents = coupon.final_price_cents;
  const charged = isCompany ? invoiceAmounts(finalCents, p) : null;
  const chargedCents = charged?.grossCents ?? finalCents;
  // The server rounds to free when the coupon leaves an amount under Stripe's minimum.
  const roundedToFree = currency != null && roundsToFreeWithCoupon(serverLineAmountCents(finalCents, isCompany, p), currency);
  if (roundedToFree) {
    return { originalCents, finalCents: 0, discountCents: originalCents, isFree: true, roundedToFree, taxCents: 0, chargedCents: 0 };
  }
  return {
    originalCents,
    finalCents,
    discountCents: coupon.discount_cents,
    isFree: finalCents <= 0,
    roundedToFree,
    taxCents: charged?.taxCents ?? 0,
    chargedCents,
  };
}

/** The final price (same basis as the page's price) to show after a coupon: 0 when the server rounds to free. */
export function couponDisplayFinalCents(coupon: ValidCoupon, isCompany: boolean, p: TaxProfile, currency?: string | null): number {
  return couponPriceBreakdown(coupon.final_price_cents, coupon, isCompany, p, currency).finalCents;
}
