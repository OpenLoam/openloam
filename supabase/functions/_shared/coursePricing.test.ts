// Deno test: deno test --allow-env supabase/functions/_shared/coursePricing.test.ts
import { assertEquals } from 'jsr:@std/assert@1';
import {
  courseCompanyBasePriceCents, enrollmentBlocksInvoice, invoiceOrderErrorResponse, parsePurchaseType,
  validateCourseCoupon,
} from './coursePricing.ts';
import type { RpcClient } from './servicePricing.ts';
import { DEFAULT_TAX_PROFILE } from './taxProfile.ts';

const noTax = { ...DEFAULT_TAX_PROFILE, registered: false };
const course = { price_cents: 125000, price_company_cents: 90000 as number | null, coaching_price_cents: 250000 };

Deno.test('purchase type: only bundle is bundle', () => {
  assertEquals(parsePurchaseType('bundle'), 'bundle');
  for (const v of ['course', '', undefined, null, 42, 'BUNDLE']) assertEquals(parsePurchaseType(v), 'course');
});

Deno.test('course: own company price, otherwise net from the private price', () => {
  assertEquals(courseCompanyBasePriceCents(course, 'course', DEFAULT_TAX_PROFILE), 90000);
  assertEquals(courseCompanyBasePriceCents({ ...course, price_company_cents: null }, 'course', DEFAULT_TAX_PROFILE), 100000);
  assertEquals(courseCompanyBasePriceCents({ ...course, price_company_cents: 0 }, 'course', DEFAULT_TAX_PROFILE), 100000);
  assertEquals(courseCompanyBasePriceCents({ ...course, price_company_cents: null }, 'course', noTax), 125000);
});

Deno.test('bundle with coaching: net from the bundle price, own company price does not apply', () => {
  assertEquals(courseCompanyBasePriceCents(course, 'bundle', DEFAULT_TAX_PROFILE), 200000);
  assertEquals(courseCompanyBasePriceCents({ ...course, coaching_price_cents: 0 }, 'bundle', DEFAULT_TAX_PROFILE), null);
});

Deno.test('no price ⇒ null', () => {
  assertEquals(courseCompanyBasePriceCents({ price_cents: 0, price_company_cents: null, coaching_price_cents: 0 }, 'course', DEFAULT_TAX_PROFILE), null);
  assertEquals(courseCompanyBasePriceCents({ price_cents: null, price_company_cents: null, coaching_price_cents: null }, 'course', DEFAULT_TAX_PROFILE), null);
});

function rpcReturning(data: unknown, error: unknown = null): RpcClient & { calls: Record<string, unknown>[] } {
  const calls: Record<string, unknown>[] = [];
  return { calls, rpc: (_fn, args) => { calls.push(args); return Promise.resolve({ data, error }); } };
}

Deno.test('empty coupon code ⇒ no coupon', async () => {
  const c = rpcReturning(null);
  for (const code of [undefined, null, '', '  ', 7]) {
    assertEquals(await validateCourseCoupon(c, { code, courseId: 'c', purchaseType: 'course', baseCents: 1000 }), null);
  }
  assertEquals(c.calls.length, 0);
});

Deno.test('the coupon is validated as company against the course, in upper case', async () => {
  const c = rpcReturning([{ valid: true, discount_cents: 9000, final_price_cents: 81000, coupon_id: 'k-1' }]);
  const r = await validateCourseCoupon(c, { code: ' vår10 ', courseId: 'c1', purchaseType: 'bundle', baseCents: 90000 });
  assertEquals(r, { ok: true, code: 'VÅR10', couponId: 'k-1', discountCents: 9000, finalPriceCents: 81000 });
  assertEquals(c.calls[0], {
    p_code: 'VÅR10', p_course_id: 'c1', p_purchase_type: 'bundle', p_amount_cents: 90000, p_customer_type: 'company',
  });
});

Deno.test('the coupon is validated as private when the card purchase is for a private person', async () => {
  const c = rpcReturning([{ valid: true, discount_cents: 100, final_price_cents: 900 }]);
  await validateCourseCoupon(c, { code: 'a', courseId: 'c1', purchaseType: 'course', baseCents: 1000, isCompany: false });
  assertEquals(c.calls[0].p_customer_type, 'private');
});

Deno.test('invalid coupon ⇒ 400 with message, RPC error ⇒ 500', async () => {
  const bad = await validateCourseCoupon(
    rpcReturning([{ valid: false, error_message: 'Kupongen gäller inte företag' }]),
    { code: 'X', courseId: 'c', purchaseType: 'course', baseCents: 1000 });
  assertEquals(bad, { ok: false, status: 400, error: 'Kupongen gäller inte företag', errorCode: 'coupon_invalid' });
  const origErr = console.error;
  console.error = () => {};
  try {
    const err = await validateCourseCoupon(rpcReturning(null, { message: 'x' }), { code: 'X', courseId: 'c', purchaseType: 'course', baseCents: 1000 });
    assertEquals(err, { ok: false, status: 500, error: 'Fel vid validering av kupongkod.', errorCode: 'coupon_check_failed' });
  } finally { console.error = origErr; }
});

Deno.test('enrollment statuses that stop the order', () => {
  for (const s of ['free', 'paid', 'invoiced']) assertEquals(enrollmentBlocksInvoice(s), 'already_enrolled');
  assertEquals(enrollmentBlocksInvoice('removed'), 'enrollment_removed');
  // pending, failed, refunded and cancelled can order (the row is reused)
  for (const s of ['pending', 'failed', 'refunded', 'cancelled', null, undefined]) assertEquals(enrollmentBlocksInvoice(s), null);
});

Deno.test('database error → response', () => {
  assertEquals(invoiceOrderErrorResponse('cohort_full'), { status: 403, error: 'cohort_full' });
  assertEquals(invoiceOrderErrorResponse('cohort_mismatch'), { status: 400, error: 'invalid_cohort' });
  assertEquals(invoiceOrderErrorResponse('already_enrolled')?.status, 400);
  assertEquals(invoiceOrderErrorResponse('enrollment_removed')?.status, 403);
  assertEquals(invoiceOrderErrorResponse('checkout_in_progress'), { status: 409, error: 'checkout_in_progress' });
  assertEquals(invoiceOrderErrorResponse('annat'), null);
  assertEquals(invoiceOrderErrorResponse(undefined), null);
});

Deno.test('the coupon id comes from validate_coupon; if missing ⇒ null (checkout stops)', async () => {
  const r = await validateCourseCoupon(
    rpcReturning([{ valid: true, discount_cents: 0, final_price_cents: 1000 }]),
    { code: 'X', courseId: 'c', purchaseType: 'course', baseCents: 1000 });
  assertEquals(r, { ok: true, code: 'X', couponId: null, discountCents: 0, finalPriceCents: 1000 });
});
