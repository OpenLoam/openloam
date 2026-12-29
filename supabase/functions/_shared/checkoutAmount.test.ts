// Deno test: deno test --allow-env supabase/functions/_shared/checkoutAmount.test.ts
import { assertEquals } from 'jsr:@std/assert@1';
import { resolveCheckoutAmount } from './checkoutAmount.ts';

const base = { originalCents: 10000, currency: 'sek' };

Deno.test('just under the limit with a coupon ⇒ free, discount = list price', () => {
  const r = resolveCheckoutAmount({ ...base, discountCents: 9701, finalCents: 299, chargedCents: 299, hasCoupon: true });
  assertEquals(r, { ok: true, finalPriceCents: 0, discountCents: 10000, roundedToFree: true });
});

Deno.test('exactly at and above the limit ⇒ unchanged', () => {
  for (const c of [300, 301]) {
    const r = resolveCheckoutAmount({ ...base, discountCents: 10000 - c, finalCents: c, chargedCents: c, hasCoupon: true });
    assertEquals(r, { ok: true, finalPriceCents: c, discountCents: 10000 - c, roundedToFree: false });
  }
});

Deno.test('0 (100 % coupon) ⇒ unchanged, no rounding', () => {
  const r = resolveCheckoutAmount({ ...base, discountCents: 10000, finalCents: 0, chargedCents: 0, hasCoupon: true });
  assertEquals(r, { ok: true, finalPriceCents: 0, discountCents: 10000, roundedToFree: false });
});

Deno.test('service 100 SEK with a fixed coupon of 99 SEK ⇒ free', () => {
  const r = resolveCheckoutAmount({ ...base, discountCents: 9900, finalCents: 100, chargedCents: 100, hasCoupon: true });
  assertEquals(r.ok && r.roundedToFree, true);
});

Deno.test('company: the limit applies to the amount incl. added VAT, not the final price', () => {
  // final 250 but charged 312 (25 % VAT) ⇒ above the limit, no rounding
  const r = resolveCheckoutAmount({ ...base, discountCents: 9750, finalCents: 250, chargedCents: 312, hasCoupon: true });
  assertEquals(r, { ok: true, finalPriceCents: 250, discountCents: 9750, roundedToFree: false });
});

Deno.test('without a coupon under the limit ⇒ amount_too_small, never free', () => {
  assertEquals(
    resolveCheckoutAmount({ originalCents: 299, currency: 'sek', discountCents: 0, finalCents: 299, chargedCents: 299, hasCoupon: false }),
    { ok: false, error: 'amount_too_small' },
  );
});

Deno.test('other currency: EUR 49 under, 50 at the limit', () => {
  const under = resolveCheckoutAmount({ originalCents: 1000, currency: 'EUR', discountCents: 951, finalCents: 49, chargedCents: 49, hasCoupon: true });
  assertEquals(under.ok && under.roundedToFree, true);
  const on = resolveCheckoutAmount({ originalCents: 1000, currency: 'EUR', discountCents: 950, finalCents: 50, chargedCents: 50, hasCoupon: true });
  assertEquals(on.ok && on.roundedToFree, false);
});
