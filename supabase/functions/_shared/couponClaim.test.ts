// Deno test: deno test --allow-env supabase/functions/_shared/couponClaim.test.ts
import { assertEquals } from 'jsr:@std/assert@1';
import { claimCoupon } from './couponClaim.ts';
import { saveCheckoutOrAbandon } from './checkoutRecords.ts';

/** One coupon with the database's rules: up only while the limit is not reached, never below 0. */
function couponDb(maxUses: number, opts: { fail?: boolean } = {}) {
  const coupon = { uses: 0 };
  return {
    coupon,
    db: {
      async rpc(fn: string) {
        if (opts.fail) return { data: null, error: { message: 'down' } };
        if (fn === '_increment_coupon_uses') return { data: coupon.uses < maxUses ? ++coupon.uses : null, error: null };
        coupon.uses = Math.max(coupon.uses - 1, 0);
        return { data: null, error: null };
      },
    },
  };
}

Deno.test('two buyers at the same moment and one use left: one gets it, the other is told', async () => {
  const { db, coupon } = couponDb(1);
  const claims = await Promise.all([claimCoupon(db, 'k'), claimCoupon(db, 'k')]);
  assertEquals(claims.map((c) => c.ok || c.code), [true, 'coupon_limit_reached']);
  assertEquals(coupon.uses, 1);
});

Deno.test('a use is given back once, and then someone else can take it', async () => {
  const { db, coupon } = couponDb(1);
  const claim = await claimCoupon(db, 'k');
  if (!claim.ok) throw new Error('not claimed');
  await claim.release();
  await claim.release();
  assertEquals(coupon.uses, 0);
  assertEquals((await claimCoupon(db, 'k')).ok, true);
  await claim.release(); // the first buyer has nothing more to give back
  assertEquals(coupon.uses, 1);
});

Deno.test('no coupon: nothing is counted; database error: no discount is given', async () => {
  const none = couponDb(1);
  const claim = await claimCoupon(none.db, null);
  if (claim.ok) await claim.release();
  assertEquals([claim.ok, none.coupon.uses], [true, 0]);
  const failed = await claimCoupon(couponDb(1, { fail: true }).db, 'k');
  assertEquals(!failed.ok && failed.code, 'coupon_check_failed');
});

/** A purchase with a coupon whose rows are saved or not. `undo` = whether the payments row can be removed again. */
async function purchase(opts: { saved: boolean; undo?: boolean }) {
  const { db, coupon } = couponDb(5);
  const claim = await claimCoupon(db, 'k');
  if (!claim.ok) throw new Error('not claimed');
  const result = { eq: () => result, then: (ok: (v: unknown) => unknown) => ok({ error: opts.undo === false ? { message: 'down' } : null }) };
  const saved = await saveCheckoutOrAbandon({ from: () => ({ delete: () => result }) }, {
    sessionId: 'cs_1', expire: async () => {}, releaseCoupon: claim.release,
    steps: [{ table: 'payments', save: async () => ({ error: null }) }, { save: async () => ({ error: opts.saved ? null : { message: 'down' } }) }],
  });
  return { saved, uses: coupon.uses };
}

Deno.test('a purchase that is not saved gives the use back, unless its payments row is left for the webhook', async () => {
  assertEquals(await purchase({ saved: true }), { saved: true, uses: 1 });
  assertEquals(await purchase({ saved: false }), { saved: false, uses: 0 });
  assertEquals(await purchase({ saved: false, undo: false }), { saved: false, uses: 1 });
});
