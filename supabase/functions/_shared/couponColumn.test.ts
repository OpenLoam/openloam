// Deno test: deno test --allow-env supabase/functions/_shared/couponColumn.test.ts
import { assert, assertEquals } from 'jsr:@std/assert@1';
import { insertWithCouponId, isMissingCouponIdColumn } from './couponColumn.ts';
import { servicePendingPaymentFields } from './serviceCharge.ts';
import { DEFAULT_TAX_PROFILE } from './taxProfile.ts';

Deno.test('recognises a missing coupon_id column, but not other errors', () => {
  assert(isMissingCouponIdColumn({ code: '42703', message: 'column "coupon_id" of relation "payments" does not exist' }));
  assert(isMissingCouponIdColumn({ code: 'PGRST204', message: "Could not find the 'coupon_id' column of 'payments' in the schema cache" }));
  assert(!isMissingCouponIdColumn({ code: '23503', message: 'violates foreign key constraint payments_coupon_id_fkey' }));
  assert(!isMissingCouponIdColumn({ code: '42703', message: 'column foo does not exist' }));
  assert(!isMissingCouponIdColumn(null));
});

function insertDb(results: Array<{ error: unknown }>, seen: Array<Record<string, unknown>>) {
  return {
    from: () => ({
      insert: (row: Record<string, unknown>) => {
        seen.push(row);
        return Promise.resolve(results.shift() ?? { error: null });
      },
    }),
  };
}

Deno.test('insert with coupon_id goes through in one attempt when the column exists', async () => {
  const seen: Array<Record<string, unknown>> = [];
  const r = await insertWithCouponId(insertDb([{ error: null }], seen), 'payments', { a: 1, coupon_id: 'id-1' });
  assertEquals(r.error, null);
  assertEquals(seen, [{ a: 1, coupon_id: 'id-1' }]);
});

Deno.test('if the column is missing the row is retried without coupon_id (the purchase is never lost)', async () => {
  const seen: Array<Record<string, unknown>> = [];
  const db = insertDb([{ error: { code: 'PGRST204', message: "Could not find the 'coupon_id' column" } }, { error: null }], seen);
  const r = await insertWithCouponId(db, 'payments', { a: 1, coupon_code: 'X', coupon_id: 'id-1' });
  assertEquals(r.error, null);
  assertEquals(seen, [{ a: 1, coupon_code: 'X', coupon_id: 'id-1' }, { a: 1, coupon_code: 'X' }]);
});

Deno.test('other errors are returned without a retry', async () => {
  const seen: Array<Record<string, unknown>> = [];
  const err = { code: '23505', message: 'duplicate' };
  const r = await insertWithCouponId(insertDb([{ error: err }], seen), 'payments', { a: 1, coupon_id: 'id-1' });
  assertEquals(r.error, err);
  assertEquals(seen.length, 1);
});

Deno.test('the service pending payment row carries the coupon id, but never without a coupon', () => {
  const base = { finalPriceCents: 7500, basePriceCents: 10000, discountCents: 2500, isCompany: false, taxProfile: DEFAULT_TAX_PROFILE };
  assertEquals(servicePendingPaymentFields({ ...base, couponCode: 'VAR25', couponId: 'id-1' }).coupon_id, 'id-1');
  assertEquals(servicePendingPaymentFields({ ...base, couponCode: 'VAR25' }).coupon_id, null);
  assertEquals(servicePendingPaymentFields({ ...base, couponCode: null, couponId: 'id-1' }).coupon_id, null);
});
