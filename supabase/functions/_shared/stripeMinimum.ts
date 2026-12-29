// Stripe's minimum amount per payment. Below the limit `checkout.sessions.create` refuses, so
// the checkout functions check the final amount BEFORE anything is incremented or created.
// Source: https://docs.stripe.com/currencies#minimum-and-maximum-charge-amounts (amounts in the smallest unit, öre/cent).
//
// Unknown currency ⇒ DEFAULT LIMIT 50. Deliberately low: a limit that is too high would round real purchases to
// free, one that is too low just gives Stripe's own error as before. Add the currency here when it starts being used.

export const DEFAULT_MINIMUM_CHARGE_CENTS = 50;

const MINIMUM_CHARGE_CENTS: Record<string, number> = {
  sek: 300, nok: 300, dkk: 250, eur: 50, usd: 50, gbp: 30,
  chf: 50, cad: 50, aud: 50, nzd: 50, sgd: 50, pln: 200, czk: 1500, huf: 17500,
};

export function minimumChargeCents(currency: string): number {
  return MINIMUM_CHARGE_CENTS[currency.toLowerCase()] ?? DEFAULT_MINIMUM_CHARGE_CENTS;
}

/** `ok` = pass on (0 is handled by the 100 % path), `round_to_free` = a coupon left an amount under the limit, `too_small` = nothing to round (no coupon). */
export type MinimumChargeOutcome = 'ok' | 'round_to_free' | 'too_small';

/**
 * @param amountCents the final amount that would be sent to Stripe (after coupon, VAT and company price)
 * @param hasCoupon   a coupon has contributed to the amount. Only then is it rounded to free; a price that is itself
 *                    under the limit is an incorrect price and must never give free access.
 */
export function checkMinimumCharge(amountCents: number, currency: string, hasCoupon: boolean): MinimumChargeOutcome {
  if (amountCents <= 0 || amountCents >= minimumChargeCents(currency)) return 'ok';
  return hasCoupon ? 'round_to_free' : 'too_small';
}

export const AMOUNT_TOO_SMALL_ERROR = 'amount_too_small';

export function amountTooSmall(corsHeaders: Record<string, string>): Response {
  return new Response(JSON.stringify({ error: AMOUNT_TOO_SMALL_ERROR }), {
    status: 400,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}
