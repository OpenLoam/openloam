// Deno test: deno test --allow-env supabase/functions/_shared/servicePricing.test.ts
import { assertEquals } from 'jsr:@std/assert@1';
import { serviceBasePriceCents, validateServiceCoupon, type RpcClient } from './servicePricing.ts';
import { DEFAULT_TAX_PROFILE } from './taxProfile.ts';

const noTax = { ...DEFAULT_TAX_PROFILE, registered: false };

Deno.test('private price is the price as listed; company price is its own price or the net from the private price', () => {
  assertEquals(serviceBasePriceCents({ price_cents: 125000, price_company_cents: 90000 }, false, DEFAULT_TAX_PROFILE), 125000);
  assertEquals(serviceBasePriceCents({ price_cents: 125000, price_company_cents: 90000 }, true, DEFAULT_TAX_PROFILE), 90000);
  // Missing company price: 1 250 SEK incl. 25 % = 1 000 SEK excl. (not 1 250 SEK)
  assertEquals(serviceBasePriceCents({ price_cents: 125000, price_company_cents: null }, true, DEFAULT_TAX_PROFILE), 100000);
  assertEquals(serviceBasePriceCents({ price_cents: 125000, price_company_cents: null }, true, noTax), 125000);
});

Deno.test('no price ⇒ null', () => {
  assertEquals(serviceBasePriceCents({ price_cents: null, price_company_cents: null }, true, DEFAULT_TAX_PROFILE), null);
  assertEquals(serviceBasePriceCents({ price_cents: 0, price_company_cents: null }, false, DEFAULT_TAX_PROFILE), null);
});

function rpcReturning(data: unknown, error: unknown = null): RpcClient & { calls: Record<string, unknown>[] } {
  const calls: Record<string, unknown>[] = [];
  return { calls, rpc: (_fn, args) => { calls.push(args); return Promise.resolve({ data, error }); } };
}

Deno.test('empty or missing coupon code ⇒ no coupon', async () => {
  const c = rpcReturning(null);
  for (const code of [undefined, null, '', '   ', 42]) {
    assertEquals(await validateServiceCoupon(c, { code, serviceId: 's', baseCents: 1000, isCompany: true }), null);
  }
  assertEquals(c.calls.length, 0);
});

Deno.test('valid coupon: upper-cased code and amount from the server, customer type is sent along', async () => {
  const c = rpcReturning([{ valid: true, discount_cents: 2000, final_price_cents: 8000, coupon_id: 'k-1' }]);
  const r = await validateServiceCoupon(c, { code: ' vår10 ', serviceId: 's1', baseCents: 10000, isCompany: true });
  assertEquals(r, { ok: true, code: 'VÅR10', couponId: 'k-1', discountCents: 2000, finalPriceCents: 8000 });
  assertEquals(c.calls[0].p_customer_type, 'company');
  assertEquals(c.calls[0].p_amount_cents, 10000);
  assertEquals(c.calls[0].p_purchase_type, 'service');
});

Deno.test('invalid coupon ⇒ 400 with the database message; rpc error ⇒ 500', async () => {
  const bad = await validateServiceCoupon(rpcReturning([{ valid: false, error_message: 'Kupongen har gått ut.' }]),
    { code: 'X', serviceId: 's', baseCents: 1, isCompany: false });
  assertEquals(bad, { ok: false, status: 400, error: 'Kupongen har gått ut.', errorCode: 'coupon_invalid' });
  const none = await validateServiceCoupon(rpcReturning([]), { code: 'X', serviceId: 's', baseCents: 1, isCompany: false });
  assertEquals(none, { ok: false, status: 400, error: 'Ogiltig kupongkod.', errorCode: 'coupon_invalid' });
  const err = await validateServiceCoupon(rpcReturning(null, { message: 'boom' }), { code: 'X', serviceId: 's', baseCents: 1, isCompany: false });
  assertEquals(err, { ok: false, status: 500, error: 'Fel vid validering av kupongkod.', errorCode: 'coupon_check_failed' });
});

Deno.test('the coupon id comes from validate_coupon; if missing ⇒ null (checkout stops)', async () => {
  const r = await validateServiceCoupon(
    rpcReturning([{ valid: true, discount_cents: 0, final_price_cents: 1000 }]),
    { code: 'X', serviceId: 's', baseCents: 1000, isCompany: false });
  assertEquals(r, { ok: true, code: 'X', couponId: null, discountCents: 0, finalPriceCents: 1000 });
});
