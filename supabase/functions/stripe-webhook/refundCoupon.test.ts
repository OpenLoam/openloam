// Deno test: deno test --allow-env supabase/functions/stripe-webhook/
// refund.created and charge.refunded both come for the same refund (different event ids), and
// create-refund does its own update. The coupon must be released exactly once, regardless of order and redelivery.
// The test goes through handleStripeEvent + the event log (claimEvent/runLogged) as index.ts does.
import { assertEquals } from 'jsr:@std/assert@1';
import type { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { markPaymentRefundedOnce, releasesCouponOnRefund, type RefundPaymentDb } from '../_shared/refundPayment.ts';
import { releaseCoupon } from '../_shared/coupon.ts';
import { deliver, fakeSupabase, type Row, type Tables } from './fakeSupabase.test.ts';

const payment = (over: Row = {}): Row => ({
  id: 'p1', user_id: 'u1', course_id: 'c1', service_id: null, purchase_type: 'course', stripe_session_id: 'cs_1',
  stripe_payment_intent_id: 'pi_1', status: 'completed', coupon_code: 'VAR25', coupon_id: 'id-1', ...over,
});
const setup = (over: Row = {}, opts: { noCouponIdColumn?: boolean } = {}) => {
  const tables: Tables = {
    payments: [payment(over)],
    enrollments: [{ user_id: 'u1', course_id: 'c1', payment_status: 'paid' }],
  };
  const coupons: Record<string, number> = { 'id-1': 3, VAR25: 9 };
  return { tables, coupons, ...fakeSupabase(tables, coupons, opts) };
};

Deno.test('refund.created then charge.refunded: the coupon is released once', async () => {
  const s = setup();
  assertEquals((await deliver(s.client, 'refund.created', 'evt_a')).status, 200);
  assertEquals((await deliver(s.client, 'charge.refunded', 'evt_b')).status, 200);
  assertEquals(s.coupons['id-1'], 2);
  assertEquals(s.coupons.VAR25, 9);
  assertEquals(s.rpcCalls.length, 1);
  assertEquals(s.tables.payments[0].status, 'refunded');
  assertEquals(s.tables.enrollments[0].payment_status, 'refunded');
  assertEquals(s.tables.stripe_events.map((e) => e.result), ['processed', 'processed']);
});

Deno.test('charge.refunded then refund.created: the coupon is released once', async () => {
  const s = setup();
  await deliver(s.client, 'charge.refunded', 'evt_b');
  await deliver(s.client, 'refund.created', 'evt_a');
  assertEquals(s.coupons['id-1'], 2);
  assertEquals(s.rpcCalls.length, 1);
  assertEquals(s.tables.payments[0].status, 'refunded');
  assertEquals(s.tables.enrollments[0].payment_status, 'refunded');
});

Deno.test('same event twice: the log stops the redelivery, the coupon is released once', async () => {
  const s = setup();
  await deliver(s.client, 'refund.created', 'evt_a');
  await deliver(s.client, 'refund.created', 'evt_a');
  assertEquals(s.coupons['id-1'], 2);
  assertEquals(s.rpcCalls.length, 1);
  assertEquals(s.tables.stripe_events.length, 1);
});

Deno.test('same event rerun without a log (row deleted/new id): the coupon is still released only once', async () => {
  // This is the case the log does not cover: different event ids for the same refund, or the log unavailable.
  const s = setup();
  await deliver(s.client, 'refund.created', 'evt_a');
  s.tables.stripe_events.length = 0;
  await deliver(s.client, 'refund.created', 'evt_a');
  await deliver(s.client, 'charge.refunded', 'evt_b');
  await deliver(s.client, 'charge.refunded', 'evt_b');
  assertEquals(s.coupons['id-1'], 2);
  assertEquals(s.rpcCalls.length, 1);
});

Deno.test('partial refund twice (two refund.created): the coupon is released once', async () => {
  const s = setup();
  await deliver(s.client, 'refund.created', 'evt_r1');
  await deliver(s.client, 'refund.created', 'evt_r2');
  assertEquals(s.coupons['id-1'], 2);
  assertEquals(s.rpcCalls.length, 1);
});

Deno.test('create-refund first (conditional update + release), then both webhook events: once in total', async () => {
  const s = setup();
  // The same sequence as create-refund/index.ts after the Stripe call.
  const first = await markPaymentRefundedOnce(s.client as unknown as RefundPaymentDb, 'id', 'p1');
  assertEquals(first, { changed: true, couponId: 'id-1', couponCode: 'VAR25' });
  await releaseCoupon(s.client as unknown as Parameters<typeof releaseCoupon>[0], first);
  // A second call (e.g. a double click in admin) moves nothing.
  assertEquals((await markPaymentRefundedOnce(s.client as unknown as RefundPaymentDb, 'id', 'p1')).changed, false);
  await deliver(s.client, 'refund.created', 'evt_a');
  await deliver(s.client, 'charge.refunded', 'evt_b');
  assertEquals(s.coupons['id-1'], 2);
  assertEquals(s.rpcCalls.length, 1);
  // The webhook came too late to move the payments row but should still clean up the follow-up rows.
  assertEquals(s.tables.enrollments[0].payment_status, 'refunded');
});

Deno.test('webhook first, then create-refund: create-refund does not release again', async () => {
  const s = setup();
  await deliver(s.client, 'refund.created', 'evt_a');
  const r = await markPaymentRefundedOnce(s.client as unknown as RefundPaymentDb, 'stripe_payment_intent_id', 'pi_1');
  assertEquals(r.changed, false);
  assertEquals(s.coupons['id-1'], 2);
  assertEquals(s.rpcCalls.length, 1);
});

Deno.test('purchase without an id (before the migration) is released by code, once', async () => {
  const s = setup({ coupon_id: null });
  await deliver(s.client, 'refund.created', 'evt_a');
  await deliver(s.client, 'charge.refunded', 'evt_b');
  assertEquals(s.coupons.VAR25, 8);
  assertEquals(s.coupons['id-1'], 3);
  assertEquals(s.rpcCalls.map((c) => c.fn), ['_decrement_coupon_uses']);
});

Deno.test('the coupon_id column is missing in the database: fallback by code, still once', async () => {
  const s = setup({}, { noCouponIdColumn: true });
  await deliver(s.client, 'refund.created', 'evt_a');
  await deliver(s.client, 'charge.refunded', 'evt_b');
  assertEquals(s.coupons.VAR25, 8);
  assertEquals(s.rpcCalls.map((c) => c.fn), ['_decrement_coupon_uses']);
  assertEquals(s.tables.payments[0].status, 'refunded');
});

Deno.test('purchase without a coupon: no countdown but the status becomes refunded', async () => {
  const s = setup({ coupon_code: null, coupon_id: null });
  await deliver(s.client, 'refund.created', 'evt_a');
  await deliver(s.client, 'charge.refunded', 'evt_b');
  assertEquals(s.rpcCalls.length, 0);
  assertEquals(s.tables.payments[0].status, 'refunded');
  assertEquals(s.tables.enrollments[0].payment_status, 'refunded');
});

Deno.test('unknown payment (no row for the payment intent): no countdown and no error', async () => {
  const s = setup();
  const res = await deliver(s.client, 'refund.created', 'evt_a', 'pi_okand');
  assertEquals(res.status, 200);
  assertEquals(s.rpcCalls.length, 0);
  assertEquals(s.tables.payments[0].status, 'completed');
});

Deno.test('create-refund (sync) of an expired/failed payment: the coupon is not released again', async () => {
  for (const status of ['expired', 'failed']) {
    const s = setup({ status });
    // The same sequence as create-refund/index.ts: payment.status was read before the update.
    const r = await markPaymentRefundedOnce(s.client as unknown as RefundPaymentDb, 'id', 'p1');
    assertEquals(r.changed, true);
    if (r.changed && releasesCouponOnRefund(status)) {
      await releaseCoupon(s.client as unknown as Parameters<typeof releaseCoupon>[0], r);
    }
    assertEquals(s.rpcCalls.length, 0);
    assertEquals(s.coupons['id-1'], 3);
  }
});

Deno.test('releasesCouponOnRefund: only failed/expired have already released the coupon', () => {
  for (const st of ['completed', 'paid', 'pending', null, undefined]) assertEquals(releasesCouponOnRefund(st), true);
  for (const st of ['failed', 'expired']) assertEquals(releasesCouponOnRefund(st), false);
});

// ── a refund marks only the service purchase it paid for ──
const purchase = (id: string, over: Row = {}): Row => ({
  id, user_id: 'u1', service_id: 's1', stripe_session_id: `cs_${id}`, stripe_payment_intent_id: `pi_${id}`,
  payment_status: 'paid', amount_paid_cents: 50000, invoice_company_name: null, ...over,
});
const serviceSetup = (purchases: Row[], over: Row = {}) => {
  const tables: Tables = {
    payments: [payment({ course_id: null, service_id: 's1', purchase_type: 'service', coupon_code: null, coupon_id: null, ...over })],
    service_purchases: purchases,
  };
  const statuses = () => Object.fromEntries(tables.service_purchases.map((r) => [r.id, r.payment_status]));
  return { tables, statuses, ...fakeSupabase(tables, {}) };
};
/** Both events Stripe sends for a refund, then a second delivery with a new id. */
const refundTwice = async (client: SupabaseClient) => {
  assertEquals((await deliver(client, 'refund.created', 'evt_a')).status, 200);
  assertEquals((await deliver(client, 'charge.refunded', 'evt_b')).status, 200);
  assertEquals((await deliver(client, 'refund.created', 'evt_c')).status, 200);
};
const noIds = { stripe_session_id: null, stripe_payment_intent_id: null };

Deno.test('same service bought twice, one refunded: the other purchase stays paid', async () => {
  const s = serviceSetup([purchase('2'), purchase('1'), purchase('3', { payment_status: 'pending', amount_paid_cents: null })]);
  await refundTwice(s.client);
  assertEquals(s.statuses(), { 2: 'paid', 1: 'refunded', 3: 'pending' });
  assertEquals(s.tables.payments[0].status, 'refunded');
});

Deno.test('create-refund moved the payment first: the webhook still marks only that purchase', async () => {
  const s = serviceSetup([purchase('1'), purchase('2')], { status: 'refunded' });
  await refundTwice(s.client);
  assertEquals(s.statuses(), { 1: 'refunded', 2: 'paid' });
});

Deno.test('service refund before the purchase was fulfilled: the pending row becomes refunded', async () => {
  const s = serviceSetup([purchase('1', { payment_status: 'pending', stripe_payment_intent_id: null }), purchase('2')]);
  await refundTwice(s.client);
  assertEquals(s.statuses(), { 1: 'refunded', 2: 'paid' });
});

Deno.test('service refund without an account: matched on the session, other buyers untouched', async () => {
  const s = serviceSetup([purchase('1', { user_id: null }), purchase('2', { user_id: null }), purchase('3', { user_id: 'u2' })], { user_id: null });
  await refundTwice(s.client);
  assertEquals(s.statuses(), { 1: 'refunded', 2: 'paid', 3: 'paid' });
});

Deno.test('service refund: invoice purchases are never touched, whatever ids they carry', async () => {
  const invoice = { invoice_company_name: 'Bolaget AB' };
  for (const over of [{}, { stripe_session_id: null }]) {
    const s = serviceSetup([
      purchase('1', invoice), purchase('2', { ...invoice, ...noIds }), purchase('3', { ...invoice, ...noIds, payment_status: 'invoiced' }),
    ], over);
    await refundTwice(s.client);
    assertEquals(s.statuses(), { 1: 'paid', 2: 'paid', 3: 'invoiced' });
  }
});

Deno.test('payment with a session no purchase has: nothing is guessed', async () => {
  const s = serviceSetup([purchase('2'), purchase('3', noIds)]);
  await refundTwice(s.client);
  assertEquals(s.statuses(), { 2: 'paid', 3: 'paid' });
});

Deno.test('payment without a session: matched on the payment intent', async () => {
  const s = serviceSetup([purchase('2', { stripe_session_id: null }), purchase('1', { stripe_session_id: null }), purchase('3', noIds)], { stripe_session_id: null });
  await refundTwice(s.client);
  assertEquals(s.statuses(), { 2: 'paid', 1: 'refunded', 3: 'paid' });
});

Deno.test('no ids at all: the only possible card purchase is marked, and a repeated event never moves on', async () => {
  const s = serviceSetup([
    purchase('9', noIds),
    purchase('2'),                                               // belongs to another payment
    purchase('3', { ...noIds, amount_paid_cents: 0 }),           // free purchase
    purchase('4', { ...noIds, amount_paid_cents: null }),        // cleared by the retention purge
    purchase('5', { ...noIds, user_id: 'u2' }),                  // another buyer
    purchase('6', { ...noIds, service_id: 's2' }),               // another service
  ], { stripe_session_id: null });
  await deliver(s.client, 'refund.created', 'evt_first');
  const expected = { 9: 'refunded', 2: 'paid', 3: 'paid', 4: 'paid', 5: 'paid', 6: 'paid' };
  assertEquals(s.statuses(), expected);
  s.tables.service_purchases.push(purchase('7', noIds));
  await refundTwice(s.client);
  assertEquals(s.statuses(), { ...expected, 7: 'paid' });
});

Deno.test('no ids and two possible card purchases: neither is marked', async () => {
  const s = serviceSetup([purchase('8', noIds), purchase('9', noIds)], { stripe_session_id: null });
  await refundTwice(s.client);
  assertEquals(s.statuses(), { 8: 'paid', 9: 'paid' });
  assertEquals(s.tables.payments[0].status, 'refunded');
});
