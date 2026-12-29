// Mirror of supabase/functions/_shared/stripeMinimum.ts: Stripe's minimum amount per payment, in the smallest
// unit (öre/cent). Keep in sync with the edge file; stripeMinimum.test.ts compares the values with it.
// Unknown currency ⇒ default limit 50.

export const DEFAULT_MINIMUM_CHARGE_CENTS = 50;

export const MINIMUM_CHARGE_CENTS: Record<string, number> = {
  sek: 300, nok: 300, dkk: 250, eur: 50, usd: 50, gbp: 30,
  chf: 50, cad: 50, aud: 50, nzd: 50, sgd: 50, pln: 200, czk: 1500, huf: 17500,
};

export function minimumChargeCents(currency: string): number {
  return MINIMUM_CHARGE_CENTS[currency.toLowerCase()] ?? DEFAULT_MINIMUM_CHARGE_CENTS;
}

/** An amount above zero but under the limit that comes from a coupon is rounded to free by the server. */
export function roundsToFreeWithCoupon(chargedCents: number, currency: string): boolean {
  return chargedCents > 0 && chargedCents < minimumChargeCents(currency);
}
