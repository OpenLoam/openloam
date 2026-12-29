// Deno test: deno test --allow-env supabase/functions/_shared/
import { assertEquals } from 'jsr:@std/assert@1';
import { releaseCoupon } from './coupon.ts';
import { failPendingSession, type Db } from '../stripe-webhook/fulfil.ts';

type Row = Record<string, unknown>;

function fakeDb(payments: Row[], coupons: Record<string, number>): Db & { rpc: (fn: string, a: Record<string, unknown>) => Promise<{ error: unknown }> } {
  return {
    rpc(fn: string, a: Record<string, unknown>) {
      if (fn === '_decrement_coupon_uses') { const c = a.p_code as string; coupons[c] = Math.max((coupons[c] ?? 0) - 1, 0); }
      if (fn === '_decrement_coupon_uses_by_id') { const c = a.p_coupon_id as string; coupons[c] = Math.max((coupons[c] ?? 0) - 1, 0); }
      return Promise.resolve({ error: null });
    },
    from(table: string) {
      const rows = table === 'payments' ? payments : [];
      let patch: Row = {};
      let isUpdate = false;
      let wantRows = false;
      const filters: Array<(r: Row) => boolean> = [];
      const b: Record<string, unknown> = {
        update(p: Row) { isUpdate = true; patch = p; return b; },
        delete() { return b; },
        select() { wantRows = true; return b; },
        eq(k: string, v: unknown) { filters.push((r) => r[k] === v); return b; },
        then(res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) {
          const hit = rows.filter((r) => filters.every((f) => f(r)));
          if (isUpdate) hit.forEach((r) => Object.assign(r, patch));
          return Promise.resolve({ data: wantRows ? hit.map((r) => ({ ...r })) : null, error: null }).then(res, rej);
        },
      };
      return b;
    },
  };
}

const ctx = { session: { id: 'cs_A' }, userId: 'u1', courseId: 'c1' };

async function fail(db: ReturnType<typeof fakeDb>, status: 'failed' | 'expired') {
  const r = await failPendingSession(db, ctx, status);
  await releaseCoupon(db, r);
}

Deno.test('coupon is counted down once on expired, not on redelivery', async () => {
  const coupons = { SOMMAR: 3 };
  const db = fakeDb([{ stripe_session_id: 'cs_A', status: 'pending', coupon_code: 'SOMMAR' }], coupons);
  await fail(db, 'expired');
  assertEquals(coupons.SOMMAR, 2);
  await fail(db, 'expired');
  assertEquals(coupons.SOMMAR, 2);
});

Deno.test('coupon is counted down on async_payment_failed', async () => {
  const coupons = { SOMMAR: 1 };
  const db = fakeDb([{ stripe_session_id: 'cs_A', status: 'pending', coupon_code: 'SOMMAR' }], coupons);
  await fail(db, 'failed');
  assertEquals(coupons.SOMMAR, 0);
});

Deno.test('no countdown without a coupon', async () => {
  const coupons = { SOMMAR: 3 };
  const db = fakeDb([{ stripe_session_id: 'cs_A', status: 'pending', coupon_code: null }], coupons);
  await fail(db, 'expired');
  assertEquals(coupons.SOMMAR, 3);
});

Deno.test('no countdown when the row is already paid or refunded', async () => {
  for (const status of ['completed', 'refunded']) {
    const coupons = { SOMMAR: 3 };
    const db = fakeDb([{ stripe_session_id: 'cs_A', status, coupon_code: 'SOMMAR' }], coupons);
    await fail(db, 'expired');
    assertEquals(coupons.SOMMAR, 3);
  }
});

Deno.test('never counts below 0 and RPC errors are caught', async () => {
  const coupons = { SOMMAR: 0 };
  const db = fakeDb([], coupons);
  await releaseCoupon(db, { couponCode: 'SOMMAR' });
  assertEquals(coupons.SOMMAR, 0);
  await releaseCoupon({ rpc: () => Promise.reject(new Error('boom')) }, { couponCode: 'SOMMAR' });
  await releaseCoupon({ rpc: () => Promise.reject(new Error('boom')) }, { couponId: 'id-1' });
  await releaseCoupon({ rpc: () => Promise.resolve({ error: { message: 'x' } }) }, { couponCode: 'SOMMAR' });
});

Deno.test('releases by id, not by code, when the purchase has an id', async () => {
  // The old and new coupon share a code; only the one with the id should be counted down.
  const coupons: Record<string, number> = { 'id-ny': 2, 'id-gammal': 5, VAR25: 7 };
  const db = fakeDb([{ stripe_session_id: 'cs_A', status: 'pending', coupon_code: 'VAR25', coupon_id: 'id-gammal' }], coupons);
  await fail(db, 'expired');
  assertEquals(coupons['id-gammal'], 4);
  assertEquals(coupons['id-ny'], 2);
  assertEquals(coupons.VAR25, 7);
  // Redelivery: the row is no longer pending, no new countdown.
  await fail(db, 'expired');
  assertEquals(coupons['id-gammal'], 4);
});

Deno.test('row without an id falls back to code', async () => {
  const coupons: Record<string, number> = { VAR25: 7, 'id-1': 3 };
  const db = fakeDb([{ stripe_session_id: 'cs_A', status: 'pending', coupon_code: 'VAR25', coupon_id: null }], coupons);
  await fail(db, 'failed');
  assertEquals(coupons.VAR25, 6);
  assertEquals(coupons['id-1'], 3);
});

Deno.test('refund: id takes precedence over code, an empty reference does nothing', async () => {
  const coupons: Record<string, number> = { 'id-1': 2, VAR25: 4 };
  const db = fakeDb([], coupons);
  await releaseCoupon(db, { couponId: 'id-1', couponCode: 'VAR25' });
  assertEquals(coupons, { 'id-1': 1, VAR25: 4 });
  await releaseCoupon(db, { couponId: null, couponCode: 'VAR25' });
  assertEquals(coupons, { 'id-1': 1, VAR25: 3 });
  await releaseCoupon(db, { couponId: null, couponCode: null });
  await releaseCoupon(db, {});
  assertEquals(coupons, { 'id-1': 1, VAR25: 3 });
});

Deno.test('select without the coupon_id column (migration not run) gives the code fallback', async () => {
  const coupons: Record<string, number> = { VAR25: 7 };
  const base = fakeDb([{ stripe_session_id: 'cs_A', status: 'pending', coupon_code: 'VAR25' }], coupons);
  let calls = 0;
  const db = {
    rpc: base.rpc,
    from(t: string) {
      const b = base.from(t);
      const origSelect = b.select;
      b.select = (cols: string) => {
        calls++;
        if (cols.includes('coupon_id')) {
          return Promise.resolve({ data: null, error: { code: '42703', message: 'column payments.coupon_id does not exist' } });
        }
        return origSelect(cols);
      };
      return b;
    },
  } as ReturnType<typeof fakeDb>;
  await fail(db, 'expired');
  assertEquals(calls, 2);
  assertEquals(coupons.VAR25, 6);
});
