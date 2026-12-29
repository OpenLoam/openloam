// Service purchases in the "prices excl. tax" mode: recomputation of the amounts in `payments` to the same basis
// as the charged amount. Pure function, no DB, so that it can be tested without Stripe.

export interface ServiceAmountRow {
  status?: string | null;
  original_amount_cents?: number | null;
  discount_cents?: number | null;
}

export interface ServiceAmountPatch {
  amount_cents: number;
  original_amount_cents?: number;
  discount_cents?: number;
}

const isCents = (n: unknown): n is number => typeof n === 'number' && Number.isInteger(n) && n >= 0;

/**
 * For services checkout saves the line amount and the price list's original/discount. In the excl. tax mode
 * Stripe Tax adds the tax on top of the line amount, so only in the webhook is the charged amount known
 * (`amount_total`) and its relation to the line amount (`amount_subtotal`).
 *
 * Then (ratio k = amount_total / amount_subtotal):
 * - `amount_cents` = `amount_total` (what was charged, incl. tax)
 * - `original_amount_cents` = round(original · k)
 * - `discount_cents` = original' − `amount_total`, i.e. original − discount = charged exactly.
 *   The discount is computed as a difference instead of being scaled separately, so rounding can never differ by one öre.
 * Without a coupon (original `null`) only `amount_cents` changes.
 *
 * Nothing is changed (`{}`) when:
 * - no tax was added (`amount_total` ≤ `amount_subtotal`: the incl. tax mode or no tax; then
 *   the amount is already the charged one),
 * - the amounts are missing or not integers, or the subtotal is 0 (a 100 % coupon never comes here),
 * - the row is refunded (never touched) or no longer `pending` (redelivery does not recompute once more).
 */
export function serviceTaxBasisPatch(
  session: { amount_total?: number | null; amount_subtotal?: number | null },
  row: ServiceAmountRow | null | undefined,
): Partial<ServiceAmountPatch> {
  if (!row || row.status !== 'pending') return {};
  const { amount_total: total, amount_subtotal: subtotal } = session;
  if (!isCents(total) || !isCents(subtotal) || subtotal === 0 || total <= subtotal) return {};

  const patch: ServiceAmountPatch = { amount_cents: total };
  const original = row.original_amount_cents;
  if (isCents(original)) {
    const scaled = Math.round((original * total) / subtotal);
    patch.original_amount_cents = scaled;
    patch.discount_cents = Math.max(0, scaled - total);
  }
  return patch;
}
