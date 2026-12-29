import { assertEquals } from 'jsr:@std/assert@1';
import { COUPON_REASONS, couponReason } from './couponReason.ts';
import { validateCourseCoupon } from './coursePricing.ts';
import { validateServiceCoupon, type RpcClient } from './servicePricing.ts';

Deno.test('a known code is kept; a missing or unknown one becomes coupon_invalid', () => {
  for (const code of COUPON_REASONS) assertEquals(couponReason(code), code);
  for (const code of [undefined, null, '', 'coupon_new', 42]) assertEquals(couponReason(code), 'coupon_invalid');
});

Deno.test('both checkouts pass on the code beside the Swedish text', async () => {
  const db: RpcClient = {
    rpc: () => Promise.resolve({ data: [{ valid: false, error_message: 'Text.', error_code: 'coupon_company_only' }], error: null }),
  };
  const refused = { ok: false as const, status: 400, error: 'Text.', errorCode: 'coupon_company_only' };
  assertEquals(await validateCourseCoupon(db, { code: 'X', courseId: 'c', purchaseType: 'course', baseCents: 1, isCompany: false }), refused);
  assertEquals(await validateServiceCoupon(db, { code: 'X', serviceId: 's', baseCents: 1, isCompany: false }), refused);
});
