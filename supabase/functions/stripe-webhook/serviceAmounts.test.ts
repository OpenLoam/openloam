// Deno test: deno test --allow-env supabase/functions/stripe-webhook/
import { assertEquals } from 'jsr:@std/assert@1';
import { serviceTaxBasisPatch } from './serviceAmounts.ts';
import { fulfilPaidSession, type Db, type FulfilContext } from './fulfil.ts';

const pending = (over = {}) => ({ status: 'pending', original_amount_cents: 100000, discount_cents: 20000, ...over });

Deno.test('excl. tax: original, discount and amount on the incl. basis, original − discount = charged', () => {
  // line amount 80 000 (after 20 % discount), Stripe adds 25 % ⇒ 100 000
  const p = serviceTaxBasisPatch({ amount_subtotal: 80000, amount_total: 100000 }, pending());
  assertEquals(p, { amount_cents: 100000, original_amount_cents: 125000, discount_cents: 25000 });
});

Deno.test('excl. tax: rounding always gives original − discount = charged', () => {
  for (const [orig, sub, tot] of [[9999, 7777, 9721], [12345, 10001, 12501], [333, 301, 376]]) {
    const p = serviceTaxBasisPatch({ amount_subtotal: sub, amount_total: tot }, pending({ original_amount_cents: orig }));
    assertEquals(p.original_amount_cents! - p.discount_cents!, tot);
    assertEquals(p.amount_cents, tot);
  }
});

Deno.test('excl. tax without a coupon: only amount_cents', () => {
  assertEquals(
    serviceTaxBasisPatch({ amount_subtotal: 80000, amount_total: 100000 }, pending({ original_amount_cents: null, discount_cents: 0 })),
    { amount_cents: 100000 },
  );
});

Deno.test('incl. tax (total = subtotal): nothing changes', () => {
  assertEquals(serviceTaxBasisPatch({ amount_subtotal: 100000, amount_total: 100000 }, pending()), {});
});

Deno.test('no tax / missing amounts / 0: nothing changes', () => {
  assertEquals(serviceTaxBasisPatch({ amount_subtotal: 100000, amount_total: 90000 }, pending()), {});
  assertEquals(serviceTaxBasisPatch({ amount_total: 100000 }, pending()), {});
  assertEquals(serviceTaxBasisPatch({ amount_subtotal: 0, amount_total: 0 }, pending()), {});
  assertEquals(serviceTaxBasisPatch({ amount_subtotal: 1.5, amount_total: 2 }, pending()), {});
});

Deno.test('refunded or already completed row is never changed', () => {
  const s = { amount_subtotal: 80000, amount_total: 100000 };
  assertEquals(serviceTaxBasisPatch(s, pending({ status: 'refunded' })), {});
  assertEquals(serviceTaxBasisPatch(s, pending({ status: 'completed' })), {});
  assertEquals(serviceTaxBasisPatch(s, null), {});
});

// ── Through fulfilPaidSession, with in-memory DB ──────────────────────────────────
type Row = Record<string, unknown>;
function fakeDb(tables: Record<string, Row[]>): Db {
  return {
    from(table: string) {
      const rows = tables[table] ?? (tables[table] = []);
      let op: 'select' | 'update' = 'select';
      let patch: Row = {};
      const filters: Array<(r: Row) => boolean> = [];
      let wantRows = false;
      const run = () => {
        const hit = rows.filter((r) => filters.every((f) => f(r)));
        if (op === 'update') hit.forEach((r) => Object.assign(r, patch));
        return { data: wantRows || op === 'select' ? hit.map((r) => ({ ...r })) : null, error: null };
      };
      const b: Record<string, unknown> = {
        update(p: Row) { op = 'update'; patch = p; return b; },
        select() { wantRows = true; return b; },
        eq(k: string, v: unknown) { filters.push((r) => r[k] === v); return b; },
        neq(k: string, v: unknown) { filters.push((r) => r[k] !== v); return b; },
        in(k: string, v: unknown[]) { filters.push((r) => v.includes(r[k])); return b; },
        then(res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) { return Promise.resolve(run()).then(res, rej); },
      };
      return b;
    },
  };
}
const deps = { onPurchasePaid: () => Promise.resolve(), onEventPaid: () => {} };
const ctx = (sub: number, tot: number): FulfilContext => ({
  session: { id: 'cs_1', payment_status: 'paid', amount_subtotal: sub, amount_total: tot, metadata: {} },
  userId: 'u1', serviceId: 's1', amountPaid: tot, currency: 'SEK',
  paidAt: '2026-12-06T10:00:00Z', paymentIntentId: 'pi_1', customerEmail: 'a@b.test',
});
const world = (status = 'pending') => ({
  service_purchases: [{ user_id: 'u1', service_id: 's1', stripe_session_id: 'cs_1', payment_status: 'pending' }],
  payments: [{ stripe_session_id: 'cs_1', status, amount_cents: 80000, original_amount_cents: 100000, discount_cents: 20000 }],
});

Deno.test('webhook: service excl. tax is recomputed once, redelivery does not recompute', async () => {
  const t = world();
  const db = fakeDb(t);
  await fulfilPaidSession(db, ctx(80000, 100000), deps);
  assertEquals([t.payments[0].amount_cents, t.payments[0].original_amount_cents, t.payments[0].discount_cents], [100000, 125000, 25000]);
  await fulfilPaidSession(db, ctx(80000, 100000), deps);
  assertEquals([t.payments[0].amount_cents, t.payments[0].original_amount_cents, t.payments[0].discount_cents], [100000, 125000, 25000]);
});

Deno.test('webhook: service incl. tax is not touched', async () => {
  const t = world();
  await fulfilPaidSession(fakeDb(t), ctx(80000, 80000), deps);
  assertEquals([t.payments[0].amount_cents, t.payments[0].original_amount_cents, t.payments[0].discount_cents], [80000, 100000, 20000]);
});

Deno.test('webhook: refunded payments row is not touched', async () => {
  const t = world('refunded');
  await fulfilPaidSession(fakeDb(t), ctx(80000, 100000), deps);
  assertEquals([t.payments[0].status, t.payments[0].amount_cents, t.payments[0].original_amount_cents, t.payments[0].discount_cents], ['refunded', 80000, 100000, 20000]);
});

Deno.test('webhook: course (no serviceId) is recomputed once by the course rule, not also by the service part', async () => {
  const t = world();
  const c = { ...ctx(80000, 100000), serviceId: undefined, courseId: 'c1' };
  await fulfilPaidSession(fakeDb({ ...t, enrollments: [] }), c, deps);
  // One recomputation: 100 000 · 100 000 / 80 000 = 125 000 (two would give 156 250).
  assertEquals([t.payments[0].amount_cents, t.payments[0].original_amount_cents, t.payments[0].discount_cents], [100000, 125000, 25000]);
});
