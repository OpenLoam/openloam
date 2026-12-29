// Course purchases in the "prices excl. tax" mode: original and discount in `payments` are recomputed to the same
// basis as the charged amount (incl. tax). Pure function, no DB. Services have their own
// counterpart (`serviceAmounts.ts`) with the same rule.

export interface CourseAmountRow {
  status?: string | null;
  original_amount_cents?: number | null;
  discount_cents?: number | null;
}

export interface CourseAmountPatch {
  original_amount_cents: number;
  discount_cents: number;
}

const isCents = (n: unknown): n is number => typeof n === 'number' && Number.isInteger(n) && n >= 0;

/**
 * create-checkout-session puts the coupon in the line's `unit_amount` (no Stripe `discounts`). The session's
 * `amount_subtotal` is therefore the final price after discount and before tax, and the ratio k = `amount_total` /
 * `amount_subtotal` is a pure tax ratio (1.25 at 25 %). The amounts in `payments` are saved before tax
 * (original = the price list, discount = the coupon), so for `original − discount = charged` to hold we compute:
 * - `original_amount_cents` = round(original · k)
 * - `discount_cents` = original' − `amount_total` (as a difference, so rounding never differs by one öre)
 * `amount_cents` is written separately (`coursePaymentAmountPatch`, = `amount_total`).
 * Example: 1 000 SEK excl. and coupon 200 SEK ⇒ subtotal 800, total 1 000 ⇒ 1 250 / 250 / 1 000.
 *
 * Nothing is changed (`{}`) when:
 * - no tax was added (`amount_total` ≤ `amount_subtotal`: the incl. tax mode or no tax),
 * - the amounts are missing, not integers, or the subtotal is 0 (100 % coupon),
 * - the row lacks an original (no coupon; then only `amount_cents` changes),
 * - the row is refunded (never touched) or no longer `pending` (redelivery does not recompute again).
 */
export function courseTaxBasisPatch(
  session: { amount_total?: number | null; amount_subtotal?: number | null },
  row: CourseAmountRow | null | undefined,
): Partial<CourseAmountPatch> {
  if (!row || row.status !== 'pending') return {};
  const { amount_total: total, amount_subtotal: subtotal } = session;
  if (!isCents(total) || !isCents(subtotal) || subtotal === 0 || total <= subtotal) return {};
  const original = row.original_amount_cents;
  if (!isCents(original)) return {};
  const scaled = Math.round((original * total) / subtotal);
  return { original_amount_cents: scaled, discount_cents: Math.max(0, scaled - total) };
}
