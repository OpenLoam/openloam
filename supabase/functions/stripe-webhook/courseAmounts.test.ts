// Deno test: deno test --allow-env supabase/functions/stripe-webhook/
import { assertEquals } from 'jsr:@std/assert@1';
import { courseTaxBasisPatch } from './courseAmounts.ts';

const pending = (original: number | null, discount = 0) => ({ status: 'pending', original_amount_cents: original, discount_cents: discount });

Deno.test('excl. tax: 1 000 SEK and coupon 200 SEK give 1 250 / 250 / 1 000', () => {
  // subtotal 800 (after coupon, before tax), total 1 000 (25 % VAT)
  const p = courseTaxBasisPatch({ amount_total: 100000, amount_subtotal: 80000 }, pending(100000, 20000));
  assertEquals(p, { original_amount_cents: 125000, discount_cents: 25000 });
  assertEquals(p.original_amount_cents! - p.discount_cents!, 100000);
});

Deno.test('rounding with odd amounts: original − discount = charged exactly', () => {
  // original 999.99 SEK, coupon 33.33 SEK ⇒ subtotal 96666, 25 % ⇒ total 120833 (rounded by Stripe)
  const p = courseTaxBasisPatch({ amount_total: 120833, amount_subtotal: 96666 }, pending(99999, 3333));
  assertEquals(p.original_amount_cents, Math.round((99999 * 120833) / 96666));
  assertEquals(p.original_amount_cents! - p.discount_cents!, 120833);
});

Deno.test('without a coupon (original null): nothing to recompute', () => {
  assertEquals(courseTaxBasisPatch({ amount_total: 125000, amount_subtotal: 100000 }, pending(null)), {});
});

Deno.test('incl. tax or no tax: total = subtotal changes nothing', () => {
  assertEquals(courseTaxBasisPatch({ amount_total: 80000, amount_subtotal: 80000 }, pending(100000, 20000)), {});
  assertEquals(courseTaxBasisPatch({ amount_total: 70000, amount_subtotal: 80000 }, pending(100000, 20000)), {});
});

Deno.test('100 % coupon: subtotal 0 changes nothing', () => {
  assertEquals(courseTaxBasisPatch({ amount_total: 0, amount_subtotal: 0 }, pending(100000, 100000)), {});
});

Deno.test('refunded, completed (redelivery) or missing row is not touched', () => {
  const s = { amount_total: 100000, amount_subtotal: 80000 };
  assertEquals(courseTaxBasisPatch(s, { ...pending(100000, 20000), status: 'refunded' }), {});
  assertEquals(courseTaxBasisPatch(s, { ...pending(100000, 20000), status: 'completed' }), {});
  assertEquals(courseTaxBasisPatch(s, null), {});
});

Deno.test('missing or invalid amounts change nothing', () => {
  const row = pending(100000, 20000);
  assertEquals(courseTaxBasisPatch({}, row), {});
  assertEquals(courseTaxBasisPatch({ amount_total: 100000 }, row), {});
  assertEquals(courseTaxBasisPatch({ amount_total: 1000.5, amount_subtotal: 800 }, row), {});
});
