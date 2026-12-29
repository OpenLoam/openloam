// Price and coupon calculation for service purchases (shared by create-service-checkout-session and
// create-invoice-order). Everything is computed on the server; the client's amount is never used.
// Stripe-specific parts (coupon objects at Stripe) remain in the checkout function.
import { couponReason } from './couponReason.ts';
import { companyNetPriceCents, type TaxProfile } from './taxProfile.ts';

/** Base price in minor units before coupon, or null when the service has no payment price. */
export function serviceBasePriceCents(
  service: { price_cents: number | null; price_company_cents: number | null },
  isCompany: boolean,
  taxProfile: TaxProfile,
): number | null {
  const cents = isCompany
    ? companyNetPriceCents(service.price_cents, service.price_company_cents, taxProfile)
    : service.price_cents;
  return cents && cents > 0 ? cents : null;
}

export type CouponOutcome =
  | { ok: true; code: string; couponId: string | null; discountCents: number; finalPriceCents: number }
  | { ok: false; status: number; error: string; errorCode: string };

// Loose type for rpc (avoids type-depth problems with the real client, as in payments.ts).
export type RpcClient = { rpc: (fn: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }> };

/**
 * Validates a coupon code against `validate_coupon` (service). Empty code ⇒ null (no coupon).
 * The error messages are the same as the checkout function has always had.
 */
export async function validateServiceCoupon(
  supabase: RpcClient,
  input: { code: unknown; serviceId: string; baseCents: number; isCompany: boolean },
): Promise<CouponOutcome | null> {
  if (typeof input.code !== 'string' || input.code.trim() === '') return null;
  const code = input.code.trim().toUpperCase();

  const { data, error } = await supabase.rpc('validate_coupon', {
    p_code:          code,
    p_service_id:    input.serviceId,
    p_purchase_type: 'service',
    p_amount_cents:  input.baseCents,
    p_customer_type: input.isCompany ? 'company' : 'private',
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
