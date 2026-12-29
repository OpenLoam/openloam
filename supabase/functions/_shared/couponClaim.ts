// Takes one use of a coupon before the purchase is created. The database counts up only while the limit is not
// reached, so two purchases at the same moment can never both get the last use.
//
// Whoever claims must give the use back if the purchase is not created: `release()` does it at most once. When the
// purchase is saved, its payments row takes over: the webhook gives the use back if the session expires or is refunded.
import { releaseCoupon, type RpcDb } from './coupon.ts';

export type CouponClaim =
  | { ok: true; release: () => Promise<void> }
  | { ok: false; status: number; error: string; code: string };

const nothing: CouponClaim = { ok: true, release: async () => {} };

/** `couponId` null = the purchase has no coupon. */
export async function claimCoupon(db: RpcDb, couponId: string | null): Promise<CouponClaim> {
  if (!couponId) return nothing;
  const { data: count, error } = await db.rpc('_increment_coupon_uses', { p_coupon_id: couponId });
  if (error) {
    console.error('_increment_coupon_uses error:', error);
    return { ok: false, status: 500, error: 'Kupongkoden kunde inte kontrolleras. Försök igen.', code: 'coupon_check_failed' };
  }
  if (count === null) return { ok: false, status: 400, error: 'Kuponggränsen har nåtts.', code: 'coupon_limit_reached' };
  let released = false;
  return {
    ok: true,
    release: async () => {
      if (released) return;
      released = true;
      await releaseCoupon(db, { couponId });
    },
  };
}
