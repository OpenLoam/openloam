// Why `validate_coupon` refuses a coupon. The codes come from the database (migration 20261229100000);
// src/test/couponReasons.test.ts keeps them, this list and the translations in step.
export const COUPON_REASONS = [
  'coupon_invalid',
  'coupon_private_only',
  'coupon_company_only',
  'coupon_wrong_course',
  'coupon_wrong_service',
  'coupon_wrong_purchase_type',
  'coupon_min_amount',
] as const;

/** The database's code when it is one we know, otherwise (also before the migration has run) the general one. */
export function couponReason(code: unknown): string {
  return COUPON_REASONS.find((known) => known === code) ?? 'coupon_invalid';
}
