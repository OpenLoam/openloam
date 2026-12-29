// Releases a coupon that was counted up when the checkout was created (create-*-checkout-session)
// but whose purchase never happened (checkout.session.expired / async_payment_failed).
// Same RPC that charge.refunded uses; it never counts below 0 (GREATEST(uses_count - 1, 0)).
// Idempotency is the caller's responsibility: the reference should only be passed in when the payments row
// was actually moved from pending (see failPendingSession).

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type RpcDb = { rpc: (fn: string, args: Record<string, unknown>) => any };

export type CouponRef = { couponId?: string | null; couponCode?: string | null };

/**
 * Releases by id when the purchase has one (exactly the row that was counted up); rows without an id (purchases from before
 * migration 20261207120000) fall back to code, as before.
 */
export async function releaseCoupon(db: RpcDb, ref: CouponRef): Promise<void> {
  const { couponId, couponCode } = ref;
  if (!couponId && !couponCode) return;
  try {
    const { error } = couponId
      ? await db.rpc('_decrement_coupon_uses_by_id', { p_coupon_id: couponId })
      : await db.rpc('_decrement_coupon_uses', { p_code: couponCode });
    if (error) console.error('decrement coupon error (non-critical):', error);
  } catch (err) {
    console.error('decrement coupon threw (non-critical):', err);
  }
}
