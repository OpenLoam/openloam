// Deno test: deno test --allow-env supabase/functions/stripe-webhook/
// Refunds through the real handler and event log: a course paid twice, database errors and refunds that arrive
// before the purchase, and "Sync" in admin, which runs the same applyRefund.
import { assertEquals, assertRejects } from 'jsr:@std/assert@1';
import { applyRefund, type PaymentToRefund } from '../_shared/refundPayment.ts';
import { deliver, fakeSupabase, type Row, type Tables } from './fakeSupabase.test.ts';

const payment = (n: number, over: Row = {}): Row => ({
  id: `p${n}`, user_id: 'u1', course_id: 'c1', service_id: null, purchase_type: 'course', status: 'completed',
  stripe_session_id: `cs_${n}`, stripe_payment_intent_id: `pi_${n}`, amount_cents: n * 1000, currency: 'SEK',
  completed_at: `2026-12-0${n}T10:00:00Z`, coupon_code: null, coupon_id: null, ...over,
});
const enrollment = (n: number | null, over: Row = {}): Row => ({
  id: 'e1', user_id: 'u1', course_id: 'c1', payment_status: 'paid', purchase_type: 'course', status_before_removal: null,
  stripe_session_id: n && `cs_${n}`, stripe_payment_intent_id: n && `pi_${n}`, amount_paid_cents: (n ?? 0) * 1000, ...over,
});
type Opts = Parameters<typeof fakeSupabase>[2];
const setup = (tables: Tables, opts: Opts = {}) => ({ tables, ...fakeSupabase(tables, {}, opts) });
const access = (t: Tables) => [t.enrollments[0].payment_status, t.enrollments[0].stripe_session_id];
/** Both events that Stripe sends for one refund. */
const refund = async (s: ReturnType<typeof setup>, n: number, order = ['refund.created', 'charge.refunded']) => {
  for (const type of order) assertEquals((await deliver(s.client, type, `evt_${type}_${n}`, `pi_${n}`)).status, 200);
};

// ── a course paid twice ──
for (const order of [['refund.created', 'charge.refunded'], ['charge.refunded', 'refund.created']]) {
  Deno.test(`paid twice, ${order[0]} first: access stays until both are refunded, whichever comes first`, async () => {
    for (const [first, second] of [[1, 2], [2, 1]]) {
      const s = setup({ payments: [payment(1), payment(2)], enrollments: [enrollment(1)] });
      await refund(s, first, order);
      assertEquals(access(s.tables), ['paid', `cs_${second}`]);
      assertEquals(s.tables.enrollments[0].amount_paid_cents, second * 1000);
      // Stripe sends the first refund once more, with new ids.
      await deliver(s.client, 'refund.created', 'evt_again', `pi_${first}`);
      assertEquals(access(s.tables), ['paid', `cs_${second}`]);
      await refund(s, second, order);
      assertEquals(s.tables.enrollments[0].payment_status, 'refunded');
    }
  });
}

Deno.test('the enrollment gets what the remaining purchase paid for', async () => {
  const s = setup({ payments: [payment(1), payment(2, { purchase_type: 'bundle' }), payment(3)], enrollments: [enrollment(1)] });
  await refund(s, 1);
  assertEquals([...access(s.tables), s.tables.enrollments[0].purchase_type], ['paid', 'cs_2', 'bundle']);
  await refund(s, 2);
  assertEquals([...access(s.tables), s.tables.enrollments[0].purchase_type], ['paid', 'cs_3', 'course']);
});

Deno.test('only a completed purchase of the same course by the same person keeps the access', async () => {
  const s = setup({
    payments: [
      payment(1), payment(2, { status: 'pending' }), payment(3, { status: 'failed' }), payment(4, { status: 'refunded' }),
      payment(5, { course_id: 'c2' }), payment(6, { user_id: 'u2' }), payment(7, { purchase_type: 'event', course_id: null }),
    ],
    enrollments: [enrollment(1), enrollment(5, { id: 'e2', course_id: 'c2' })],
  });
  await refund(s, 1);
  assertEquals(s.tables.enrollments.map((e) => e.payment_status), ['refunded', 'paid']);
});

Deno.test('a removed participant stays removed while a purchase remains', async () => {
  const s = setup({ payments: [payment(1), payment(2)], enrollments: [enrollment(1, { payment_status: 'removed', status_before_removal: 'paid' })] });
  await refund(s, 1);
  assertEquals(access(s.tables), ['removed', 'cs_2']);
  await refund(s, 2);
  assertEquals(s.tables.enrollments[0].payment_status, 'refunded');
});

Deno.test('an old refund never stops a new purchase, paid or not', async () => {
  for (const [status, enrolled] of [['pending', 'pending'], ['completed', 'paid']]) {
    const s = setup({ payments: [payment(1, { status: 'refunded' }), payment(2, { status })], enrollments: [enrollment(2, { payment_status: enrolled })] });
    await refund(s, 1);
    assertEquals(access(s.tables), [enrolled, 'cs_2']);
  }
});

Deno.test('an enrollment without Stripe ids (older rows)', async () => {
  const one = setup({ payments: [payment(1)], enrollments: [enrollment(null)] });
  await refund(one, 1);
  assertEquals(one.tables.enrollments[0].payment_status, 'refunded');
  const two = setup({ payments: [payment(1), payment(2)], enrollments: [enrollment(null)] });
  await refund(two, 1);
  assertEquals(access(two.tables), ['paid', 'cs_2']);
});

Deno.test('both purchases refunded at the same time: no access is left', async () => {
  let done = false;
  const tables: Tables = { payments: [payment(1), payment(2)], enrollments: [enrollment(1)] };
  const s = setup(tables, {
    // The other refund runs in full just before the enrollment is moved to its payment.
    before: ({ table, op }) => {
      if (done || table !== 'enrollments' || op !== 'update') return;
      done = true;
      tables.payments[1].status = 'refunded'; // it saw an enrollment paid with cs_1, and left it alone
    },
  });
  await refund(s, 1);
  assertEquals(tables.enrollments[0].payment_status, 'refunded');
});

// ── A database error makes Stripe send the event again ──
for (const [table, op] of [['payments', 'select'], ['payments', 'update'], ['enrollments', 'select'], ['enrollments', 'update']]) {
  Deno.test(`database error (${op} ${table}): an error answer, and the next delivery finishes the refund once`, async () => {
    let fail = true;
    const s = setup(
      { payments: [payment(1, { coupon_code: 'TEN' })], enrollments: [enrollment(1)] },
      { before: (q) => (fail && q.table === table && q.op === op ? { message: 'connection lost' } : undefined) },
    );
    await assertRejects(() => deliver(s.client, 'refund.created', 'evt_a')); // Deno.serve answers 500
    assertEquals(s.tables.stripe_events[0].result, 'error');
    fail = false;
    assertEquals((await deliver(s.client, 'refund.created', 'evt_a')).status, 200);
    assertEquals([s.tables.payments[0].status, s.tables.enrollments[0].payment_status], ['refunded', 'refunded']);
    assertEquals(s.rpcCalls.length, 1);
  });
}

Deno.test('database error on the service purchase or the event signup: also sent again', async () => {
  for (const [table, row] of [
    ['service_purchases', { id: 's', service_id: 's1', user_id: 'u1', stripe_session_id: 'cs_1', payment_status: 'paid' }],
    ['event_signups', { id: 's', user_id: 'u1', stripe_session_id: 'cs_1', payment_status: 'paid' }],
  ] as [string, Row][]) {
    let fail = true;
    const kind = table === 'event_signups' ? { purchase_type: 'event' } : { purchase_type: 'service', service_id: 's1' };
    const s = setup(
      { payments: [payment(1, { course_id: null, ...kind })], [table]: [row] },
      { before: (q) => (fail && q.table === table && q.op === 'update' ? { message: 'connection lost' } : undefined) },
    );
    await assertRejects(() => deliver(s.client, 'refund.created', 'evt_a'));
    fail = false;
    await deliver(s.client, 'refund.created', 'evt_a');
    assertEquals(s.tables[table][0].payment_status, 'refunded');
  }
});

// ── The refund arrives before the purchase ──
const waiting = () => ({
  payments: [payment(1, { status: 'pending', stripe_payment_intent_id: null })],
  enrollments: [enrollment(1, { payment_status: 'pending', stripe_payment_intent_id: null })],
});
/** Runs `fn` and counts the attempts to send a confirmation: without a configured site each one is logged as failed. */
const confirmations = async (fn: () => Promise<void>): Promise<number> => {
  const original = console.error;
  let n = 0;
  console.error = (...args: unknown[]) => { if (String(args[0]).startsWith('Failed to send confirmation email')) n++; };
  try { await fn(); } finally { console.error = original; }
  return n;
};
const paid = (s: ReturnType<typeof setup>, id = 'evt_paid') => deliver(s.client, 'checkout.session.completed', id, 'pi_1', {
  id: 'cs_1', payment_status: 'paid', amount_total: 1000, currency: 'sek', metadata: { user_id: 'u1', course_id: 'c1', purchase_type: 'course' },
});

Deno.test('refund before the purchase: no access, no confirmation, and nothing changes when Stripe repeats itself', async () => {
  const s = setup(waiting());
  await refund(s, 1);
  assertEquals(s.tables.enrollments[0].payment_status, 'pending');
  assertEquals(await confirmations(async () => {
    for (const id of ['evt_paid', 'evt_paid', 'evt_paid_2']) assertEquals((await paid(s, id)).status, 200);
    await deliver(s.client, 'refund.created', 'evt_late');
  }), 0);
  assertEquals([s.tables.payments[0].status, s.tables.enrollments[0].payment_status], ['refunded', 'refunded']);
});

Deno.test('the refund arrives while the purchase is being recorded: seen by one of them', async () => {
  // The refund looks for the purchase, and the purchase is recorded before the refund has left its mark.
  const tables: Tables = waiting();
  let done = false;
  const s = setup(tables, {
    before: ({ table, op }) => {
      if (done || table !== 'stripe_events' || op !== 'update') return;
      done = true;
      Object.assign(tables.payments[0], { status: 'completed', stripe_payment_intent_id: 'pi_1' });
      Object.assign(tables.enrollments[0], { payment_status: 'paid', stripe_payment_intent_id: 'pi_1' });
    },
  });
  await refund(s, 1);
  assertEquals([tables.payments[0].status, tables.enrollments[0].payment_status], ['refunded', 'refunded']);
  // The refund leaves its mark after the purchase has looked for it the first time.
  const late: Tables = { ...waiting(), stripe_events: [] };
  const l = setup(late, {
    before: ({ table, op }) => {
      if (table === 'enrollments' && op === 'update' && late.stripe_events.length === 1) {
        late.stripe_events.push({ event_id: 'evt_r', type: 'refund.created', payment_intent_id: 'pi_1', result: 'processed' });
      }
    },
  });
  await paid(l);
  assertEquals([late.payments[0].status, late.enrollments[0].payment_status], ['refunded', 'refunded']);
});

Deno.test('a refund of a payment that is not the site\'s: 200, and other purchases are untouched', async () => {
  const s = setup({ payments: [payment(1)], enrollments: [enrollment(1)] });
  assertEquals((await deliver(s.client, 'refund.created', 'evt_x', 'pi_other')).status, 200);
  assertEquals([s.tables.payments[0].status, s.tables.enrollments[0].payment_status], ['completed', 'paid']);
});

Deno.test('before the migration: an early refund and a purchase are answered as before', async () => {
  const s = setup(waiting(), { noPaymentIntentColumn: true });
  await refund(s, 1);
  assertEquals(await confirmations(async () => { assertEquals((await paid(s)).status, 200); }), 1);
  assertEquals(s.tables.enrollments[0].payment_status, 'paid');
});

// ── "Sync" ──
Deno.test('Sync in admin marks the service purchase too, and can be repeated', async () => {
  const row = payment(1, { course_id: null, service_id: 's1', purchase_type: 'service', stripe_payment_intent_id: null });
  const purchases = ['cs_1', 'cs_2'].map((id) => ({ id, service_id: 's1', user_id: 'u1', stripe_session_id: id, payment_status: 'paid', invoice_company_name: null }));
  const s = setup({ payments: [row], service_purchases: purchases });
  for (let i = 0; i < 2; i++) await applyRefund(s.client, { ...row } as unknown as PaymentToRefund, 'create-refund');
  assertEquals(s.tables.payments[0].status, 'refunded');
  assertEquals(s.tables.service_purchases.map((r) => r.payment_status), ['refunded', 'paid']);
});
